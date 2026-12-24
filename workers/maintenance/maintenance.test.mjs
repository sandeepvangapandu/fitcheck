import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tick} from './index.mjs';
const settings={FITCHECK_ORIGIN:'https://preview.example',MAINTENANCE_KEY:'fixture'};
test('sends only a maintenance credential to the configured server',async()=>{const out=await tick(settings,async(url,opts)=>{assert.equal(url.href,'https://preview.example/api/fit/maintenance');assert.equal(opts.redirect,'error');assert.equal(opts.headers.authorization,'Bearer fixture');assert.equal(opts.body,undefined);return Response.json({checked:2,accepted:1,needsReview:0,unknownSubmissions:0});});assert.deepEqual(out,{checked:2,accepted:1});});
test('reports unresolved renders and makes no network call with an invalid origin',async()=>{await assert.rejects(tick(settings,async()=>Response.json({checked:0,accepted:0,needsReview:0,unknownSubmissions:1})),/Reconcile/);await assert.rejects(tick({...settings,FITCHECK_ORIGIN:'http://not-a-preview.example'},()=>assert.fail()),/canonical/);});
