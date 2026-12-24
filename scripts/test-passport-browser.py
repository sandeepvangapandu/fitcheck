"""Browser + packaged HTTP smoke using only a disposable DB and test provider transports.
Requires an existing Next production build, Python Playwright and its Chromium installation.
No real email, SMS, images, merchant callbacks, or provider charges leave the host.
"""
import json
import os
import secrets
import socket
import shutil
import subprocess
import tempfile
import time
import urllib.request
import sys
from urllib.parse import parse_qs, urlencode, urlparse, urlsplit, urlunsplit
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
if os.environ.get('FITCHECK_PG_LOCAL_TEST') != 'true':
    os.execv(sys.executable, [sys.executable, str(ROOT/'scripts/with-pg-fixture.py'), sys.executable, str(Path(__file__).resolve()), *sys.argv[1:]])
pg = urlparse(os.environ['FITCHECK_TEST_DATABASE_URL'])
assert pg.hostname == '127.0.0.1' and pg.geturl() == os.environ['FITCHECK_DATABASE_URL']
with tempfile.TemporaryDirectory(prefix='fit-browser-', dir=os.environ.get('KIROCREW_SCRATCH')) as d:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0)); port = sock.getsockname()[1]
    origin = f'http://127.0.0.1:{port}'
    key = secrets.token_hex(24)
    key_a = secrets.token_hex(24)
    controlled_turn = '--controlled-turn' in sys.argv
    app_root = ROOT
    if controlled_turn:
        # Only this throwaway build substitutes synthetic landmarks. No fixture switch exists in the shipping app.
        app_root = Path(d)/'app-build'; app_root.mkdir()
        for directory in ('app','components','lib','public'):
            shutil.copytree(ROOT/directory, app_root/directory)
        for name in ('tsconfig.json','package.json','package-lock.json','next-env.d.ts'):
            shutil.copy2(ROOT/name, app_root/name)
        (app_root/'node_modules').symlink_to(ROOT/'node_modules', target_is_directory=True)
        shutil.copy2(ROOT/'scripts/studio-fixtures/pose.mjs', app_root/'turn-fixture.mjs')
        config=(ROOT/'next.config.ts').read_text().replace('export default nextConfig;', "nextConfig.webpack = (c) => { c.resolve.alias['@mediapipe/tasks-vision$'] = process.cwd() + '/turn-fixture.mjs'; return c; };\nexport default nextConfig;")
        (app_root/'next.config.ts').write_text(config)
        subprocess.run(['node','node_modules/next/dist/bin/next','build','--webpack'],cwd=app_root,check=True,env={**os.environ,'NEXT_TELEMETRY_DISABLED':'1'})
    auth = Path(d) / 'otp-fixture.cjs'
    auth.write_text('''const original = global.fetch;
const sent = new Set();
global.fetch = async (input,init={}) => {
 const u=new URL(input.url??input);if(u.hostname==='api.fashn.ai'){
  if(u.pathname==='/v1/run')return Response.json({id:'fixture-job'});
  if(u.pathname==='/v1/status/fixture-job')return Response.json({status:'completed',output:[process.env.FITCHECK_BROWSER_FIXTURE_IMAGE]});
  throw Error('Unexpected fixture URL');
 }if(u.hostname!=="auth-fixture.invalid") return original(input,init);
 const data=JSON.parse(init.body); const name=data.email??data.phone;
 if(u.pathname==='/auth/v1/token' && u.searchParams.get('grant_type')==='pkce' && data.auth_code==='fixture-browser-code' && typeof data.code_verifier==='string' && data.code_verifier.length>=43) return Response.json({access_token:'fixture-only',user:{id:'9607c14e-5615-4bb4-94da-ae5bcb772fc8',identities:[{provider:'google'}],email_confirmed_at:'2025-01-01T00:00:00Z',app_metadata:{provider:'google'}}});
 if(u.pathname==="/auth/v1/otp"){sent.add(name);return Response.json({});}
 if(u.pathname==="/auth/v1/verify" && sent.delete(name) && data.token==="123456") return Response.json({access_token:"fixture",user:{email:data.email,phone:data.phone}});
 return Response.json({}, {status:401});};''')
    # Synthetic, non-person image for transport tests, never a real shopper photo.
    fixture=subprocess.check_output(['node','-e',"require('sharp')({create:{width:480,height:720,channels:3,background:'#295053'}}).jpeg().toBuffer().then(b=>process.stdout.write('data:image/jpeg;base64,'+b.toString('base64')))"],cwd=ROOT,text=True)
    env = {**os.environ, 'FITCHECK_BROWSER_FIXTURE_IMAGE':fixture, 'FITCHECK_FASHN_KEY':'fixture-not-a-real-key','FITCHECK_RENDER_DAILY_MAX':'20', 'NODE_OPTIONS':f'--require={auth}', 'NEXT_TELEMETRY_DISABLED':'1',
           'FITCHECK_LOGIN_MODE':'google','FITCHECK_DATA_KEY':secrets.token_hex(32),
           'FITCHECK_AUTH_URL':'https://auth-fixture.invalid','FITCHECK_AUTH_PUBLIC_KEY':'fixture',
           'FITCHECK_ORIGIN':origin,'FITCHECK_BRANDS':json.dumps([{'id':'demo','name':'Demo store','key':secrets.token_hex(24),'origins':[origin],'weeklyBudget':0},{'id':'first','key':key_a,'origins':['https://first.example'],'weeklyBudget':0},{'id':'shop','key':key,'origins':['https://shop.example'],'weeklyBudget':10}]),
           'FITCHECK_RENDER_ENABLED':'true','FITCHECK_BILLING_ENABLED':'false','FITCHECK_SIZES_ENABLED':'false'}
    log = open(Path(d)/'next.log','w+')
    proc = subprocess.Popen(['node','node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p',str(port)], cwd=app_root, env=env, stdout=log, stderr=log)
    try:
        for _ in range(100):
            try:
                with urllib.request.urlopen(origin, timeout=1): break
            except OSError: time.sleep(.1)
        with sync_playwright() as pw:
            browser=pw.chromium.launch(channel=os.environ.get('FITCHECK_TEST_BROWSER_CHANNEL', 'chrome' if Path('/Applications/Google Chrome.app').exists() else None),headless=True,args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
            ctx=browser.new_context(viewport={'width':390,'height':844}, permissions=['camera'])
            if os.environ.get('FITCHECK_SMOKE_DIAGNOSTICS') == '1':
                ctx.on('response',lambda r: print('response',r.status,urlsplit(r.url).hostname,urlsplit(r.url).path,flush=True) if '/auth/' in r.url or '/api/fit/' in r.url else None)
                ctx.on('requestfailed',lambda r: print('failed',urlsplit(r.url).hostname,urlsplit(r.url).path,r.failure,flush=True))
            p=ctx.new_page(); errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
            p.goto(origin);p.get_by_role('button',name='Measure now').click();expect(p.get_by_label('Height in centimetres')).to_be_visible();p.get_by_label('Height in centimetres').fill('70');p.get_by_role('button',name='Open the camera').click();expect(p.locator('main [role="alert"]')).to_contain_text('120');p.get_by_label('Height in centimetres').fill('171');p.get_by_role('button',name='Open the camera').click();expect(p.locator('video')).to_be_visible()
            # The controlled-turn build completes a turn within seconds, so only the real-camera run pauses for a frame.
            if not controlled_turn and os.environ.get('FITCHECK_SMOKE_PREVIEW_DIR'): p.wait_for_timeout(2500);p.screenshot(path=str(Path(os.environ['FITCHECK_SMOKE_PREVIEW_DIR'])/'fitcheck-camera.png'))
            p.get_by_role('button',name='Back',exact=True).click();
            snap_dir=os.environ.get('FITCHECK_SMOKE_PREVIEW_DIR')
            def snap(name):
                if snap_dir: p.wait_for_timeout(400); p.screenshot(path=str(Path(snap_dir)/f'fitcheck-{name}.png'))
            snap('landing')
            p.get_by_role('button',name='See an example result').click();expect(p.get_by_text('EXAMPLE · NOT YOUR DATA',exact=False)).to_be_visible()
            snap('example')
            p.get_by_role('button',name='Back',exact=True).click()
            p.get_by_role('button',name='How the camera scan works').click();expect(p.get_by_role('button',name='Start the camera')).to_be_visible();snap('guide');p.get_by_role('button',name='Back',exact=True).click()
            def google_authorize(route):
                # Redirects following a popup navigation bypass Playwright's per-URL routing.
                # Run the real start route, then simulate only the external provider hop.
                start=route.fetch(max_redirects=0); assert start.status==302
                target=urlsplit(start.headers['location'])
                assert target.scheme=='https' and target.hostname=='auth-fixture.invalid' and target.path=='/auth/v1/authorize'
                q=parse_qs(target.query)
                assert q['provider']==['google'] and q['code_challenge_method']==['s256']
                cb=urlsplit(q['redirect_to'][0]); state=parse_qs(cb.query)['state'][0]
                assert cb.scheme+'://'+cb.netloc==origin and cb.path=='/api/auth/google/callback'
                route.fulfill(response=start,headers={**start.headers,'location':urlunsplit(cb._replace(query=urlencode({'state':state,'code':'fixture-browser-code'})))})
            ctx.route(origin+'/api/auth/google/start',google_authorize)
            if controlled_turn:
                first_headers={'authorization':'Bearer '+key_a}
                first=ctx.request.post(origin+'/v1/sessions',headers=first_headers,data={'productId':'blouse','returnUrl':'https://first.example/done'});assert first.status==201
                p.goto(origin+first.json()['scanPath']);p.get_by_role('button',name='Measure now').click();p.get_by_label('Height in centimetres').fill('171');snap('height');p.get_by_role('button',name='Open the camera').click()
                expect(p.get_by_role('heading',name='Turn captured.')).to_be_visible(timeout=20000);snap('review');p.get_by_role('button',name='Save this fit to a profile').click()
                expect(p.get_by_role('button',name='Continue with Google')).to_be_visible();snap('login')
                p.get_by_role('button',name='Continue with Google').click();expect(p.get_by_role('heading',name='Whose fit is this?')).to_be_visible(timeout=15000);snap('save')
                p.get_by_label('Profile name').fill('Family');p.get_by_role('checkbox').check();p.get_by_role('button',name='Save measurements').click();expect(p.get_by_text('Your fit is saved.',exact=True)).to_be_visible()
                p.route('https://first.example/**',lambda r:r.fulfill(body='First store callback'));p.get_by_role('button',name='Return to store').click();p.wait_for_url('https://first.example/**')
                first_code=parse_qs(urlsplit(p.url).query)['result_code'][0]
                assert ctx.request.post(origin+'/v1/results',headers=first_headers,data={'resultCode':first_code}).json()=={'status':'research'}
            else:
                p.get_by_role('button',name='Use my saved fit').click();expect(p.get_by_label('Email or phone with country code')).to_have_count(0)
                p.get_by_role('button',name='Continue with Google').click();expect(p.get_by_role('heading',name='Your saved fits')).to_be_visible(timeout=15000)
            def private(action,body):
                r=ctx.request.post(origin+'/api/fit/'+action,headers={'origin':origin},data=body);assert r.ok,(action,r.status);return r.json()
            for name in (('Me',) if controlled_turn else ('Me','Family')):
                private('save',{'name':name,'fit':{'heightCm':171,'chestCm':93,'waistCm':77,'hipsCm':98},'photo':fixture,'photoConsent':True,'consent':True})
            headers={'Authorization':'Bearer '+key};sess=ctx.request.post(origin+'/v1/sessions',headers=headers,data={'productId':'shirt','returnUrl':'https://shop.example/return','garmentUrl':'https://shop.example/shirt.jpg'});assert sess.status==201
            p.goto(origin+sess.json()['scanPath']);expect(p.get_by_role('button',name='Measure now')).to_be_enabled();snap('store-landing');p.get_by_role('button',name='Use my saved fit').click();expect(p.get_by_role('heading',name='Your saved fits')).to_be_visible();p.get_by_role('combobox').select_option(label='Family');snap('store-profiles');
            p.get_by_role('button',name='Try on with this store').click();p.get_by_role('checkbox').check();p.get_by_role('button',name='Generate style preview').click();expect(p.get_by_alt_text('Generated style preview',exact=False)).to_be_visible();p.get_by_role('button',name='Back',exact=True).click()
            assert ctx.request.get(origin+'/v1/usage',headers=headers).json()[0]['completedTryOns']==1
            p.route('https://shop.example/**',lambda route:route.fulfill(body='Store callback'));p.get_by_role('button',name='Use this fit at shop.example').click();p.wait_for_url('https://shop.example/**');
            from urllib.parse import parse_qs,urlparse
            code=parse_qs(urlparse(p.url).query)['result_code'][0];res=ctx.request.post(origin+'/v1/results',headers=headers,data={'resultCode':code});assert res.json()=={'status':'research'};assert ctx.request.post(origin+'/v1/results',headers=headers,data={'resultCode':code}).status==410
            p.goto(origin);p.get_by_role('button',name='Use my saved fit').click();p.get_by_role('button',name='Try on a garment',exact=False).click();expect(p.get_by_text('5 of 5 free try-ons',exact=False)).to_be_visible();expect(p.get_by_role('button',name='Generate style preview')).to_be_disabled()
            import base64
            p.get_by_label('Choose a garment photo').set_input_files({'name':'garment.jpg','mimeType':'image/jpeg','buffer':base64.b64decode(fixture.split(',')[1])});p.get_by_role('checkbox').check();p.get_by_role('button',name='Generate style preview').click();expect(p.get_by_alt_text('Generated style preview',exact=False)).to_be_visible();expect(p.get_by_text('4 of 5 free try-ons',exact=False)).to_be_visible()
            # Demo partner store on the Fitcheck origin: product page → Fitcheck → saved fit → one-time return.
            import re as _re
            p.goto(origin+'/demo-store');expect(p.get_by_role('heading',name='Cotton straight kurta')).to_be_visible();snap('demo-store')
            p.get_by_role('button',name='Find my size').click();p.wait_for_url('**/s/**');expect(p.get_by_role('button',name='Measure now')).to_be_enabled();expect(p.get_by_text('Demo store · Cotton straight kurta')).to_be_visible()
            p.get_by_role('button',name='Use my saved fit').click();expect(p.get_by_role('heading',name='Your saved fits')).to_be_visible()
            p.get_by_role('button',name=_re.compile('^Use this fit at')).click();p.wait_for_url('**/demo-store/return**');expect(p.get_by_role('heading',name='Fit received')).to_be_visible();snap('demo-return')
            p.reload();expect(p.get_by_role('heading',name='That result has been used')).to_be_visible()
            for width in (390,1280):
                p.set_viewport_size({'width':width,'height':844});assert p.evaluate('document.documentElement.scrollWidth <= innerWidth')
            assert not errors, errors
            browser.close();print('PASS: example and guide, guest camera, simulated Google OAuth over real Fitcheck sessions, household picker, merchant callback and one-time exchange, research lock, sponsored/free quota, phone and desktop layout.')
    finally:
        proc.terminate();proc.wait(timeout=10);log.close()
