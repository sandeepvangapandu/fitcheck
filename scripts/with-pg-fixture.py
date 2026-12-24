"""Run a command with an isolated loopback PostgreSQL (never use the owner's DB)."""
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
from urllib.parse import quote

if not sys.argv[1:]:
    raise SystemExit('Supply a test command.')
with tempfile.TemporaryDirectory(prefix='fitpg-', dir=os.environ.get('KIROCREW_SCRATCH')) as directory:
    base = Path(directory)
    data = base / 'data'
    password = secrets.token_hex(24)
    keypath = base / 'fixture-password'
    with os.fdopen(os.open(keypath, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as secret:
        secret.write(password + '\n')
    subprocess.run(['initdb', '-D', str(data), '-U', 'fitcheck', '--auth-host=scram-sha-256', '--auth-local=trust', '--pwfile='+str(keypath), '--no-locale', '-E', 'UTF8'], stdout=subprocess.DEVNULL, check=True)
    keypath.unlink()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    subprocess.run(['pg_ctl', '-D', str(data), '-o', f'-h 127.0.0.1 -p {port} -k {base}', '-l', str(base/'pg.log'), '-w', 'start'], stdout=subprocess.DEVNULL, check=True)
    try:
        # Runtime tests exercise a CRUD-only role; the app cannot create tables on cold start.
        migration_dir = Path(__file__).resolve().parents[1] / 'supabase' / 'migrations'
        schema_sql = (migration_dir / '20261223170100_fitcheck_core.sql').read_text()
        app_password = secrets.token_hex(24)
        ddl = ["CREATE ROLE fitcheck_app LOGIN PASSWORD '" + app_password + "';", 'REVOKE CREATE ON SCHEMA public FROM PUBLIC;']
        for schema in ('fitcheck', 'test_passport', 'test_billing'):
            ddl.append(schema_sql.replace('fitcheck.', schema+'.').replace('schema fitcheck', 'schema '+schema).replace('exists fitcheck;', 'exists '+schema+';'))
            ddl.append(f'GRANT USAGE ON SCHEMA {schema} TO fitcheck_app;')
            privileges = 'SELECT,INSERT,UPDATE,DELETE' + (',TRUNCATE' if schema.startswith('test_') else '')
            ddl.append(f'GRANT {privileges} ON ALL TABLES IN SCHEMA {schema} TO fitcheck_app;')
        subprocess.run(['psql','-X','-q','-v','ON_ERROR_STOP=1','-h',str(base),'-p',str(port),'-U','fitcheck','-d','postgres'],input='\n'.join(ddl),text=True,stdout=subprocess.DEVNULL,check=True)
        url = f'postgresql://fitcheck_app:{quote(app_password)}@127.0.0.1:{port}/postgres'
        result = subprocess.run(sys.argv[1:], env={**os.environ, 'FITCHECK_DATABASE_URL': url, 'FITCHECK_TEST_DATABASE_URL': url, 'FITCHECK_PG_LOCAL_TEST': 'true', 'FITCHECK_DATA_KEY': secrets.token_hex(32)})
    finally:
        subprocess.run(['pg_ctl', '-D', str(data), '-m', 'fast', '-w', 'stop'], stdout=subprocess.DEVNULL, check=True)
    raise SystemExit(result.returncode)
