import test from 'node:test';
import assert from 'node:assert/strict';
import { BadRequestException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { ReportsController } from '../dist/reports/reports.controller.js';
import { ReportsService, csvCell, normalizeReportRange } from '../dist/reports/reports.service.js';

test('reports validate inclusive date filters and reject reversed or excessive ranges', () => {
  assert.deepEqual(normalizeReportRange('2026-12-01', '2026-12-07').from, '2026-12-01');
  assert.equal(normalizeReportRange('2026-12-01', '2026-12-07').endExclusive.toISOString(), '2026-12-08T00:00:00.000Z');
  assert.throws(() => normalizeReportRange('2026-12-08', '2026-12-07'), BadRequestException);
  assert.throws(() => normalizeReportRange('2026-02-31', '2026-03-01'), BadRequestException);
  assert.throws(() => normalizeReportRange('2025-01-01', '2026-12-22'), BadRequestException);
});

test('report aggregates are owner scoped, filter delivery dates, and calculate status metrics', async () => {
  const calls=[];
  const db={query:async(sql,values)=>{
    calls.push({sql,values});
    if(sql.includes('WITH scoped AS') && !sql.includes('recipient_stats'))return{rows:[{campaigns:2,recipients:5,excluded:1}]};
    if(sql.includes('AS queued')&&sql.includes('FROM sms_deliveries d')&&!sql.includes('GROUP BY'))return{rows:[{queued:1,sent:2,delivered:3,failed:1,unknown:1}]};
    if(sql.includes('GROUP BY d.channel'))return{rows:[{channel:'email',queued:1,sent:1,delivered:2,failed:0,unknown:0}]};
    if(sql.includes('GROUP BY d.provider,d.channel'))return{rows:[{channel:'email',provider:'brevo',submitted:2,delivered:1,failed:0,unknown:0}]};
    if(sql.includes('d.queued_at::date::text'))return{rows:[{date:'2026-12-03',queued:2,delivered:1,failed:0}]};
    if(sql.includes('recipient_stats AS'))return{rows:[{id:'campaign',name:'Launch',status:'draft',channels:['email'],createdAt:new Date('2026-12-03Z'),dispatchedAt:new Date('2026-12-03Z'),recipientsTargeted:5,excludedRecipients:1,queued:1,sent:2,delivered:3,failed:1,unknown:1,providers:['brevo']}]};
    if(sql.includes('provider_fallback'))return{rows:[{count:1}]};
    return{rows:[]};
  }};
  const result=await new ReportsService(db).overview('owner-id','2026-12-01','2026-12-07');
  assert.equal(result.totals.campaigns,2);assert.equal(result.totals.recipientsTargeted,5);assert.equal(result.totals.queued,1);
  assert.equal(result.totals.deliverySuccessRate,3/7);assert.equal(result.channels[0].channel,'email');assert.equal(result.emailFallbacks,1);
  assert.ok(calls.every(({values})=>values[0]==='owner-id'));
  assert.ok(calls.every(({values})=>values[1].toISOString()==='2026-12-01T00:00:00.000Z'&&values[2].toISOString()==='2026-12-08T00:00:00.000Z'));
  assert.ok(calls.every(({sql})=>sql.includes('owner_user_id=$1')));
});

test('CSV export contains aggregate campaign rows and neutralizes spreadsheet formulas', async () => {
  const db={query:async()=>({rows:[{id:'id',name:'=SUM(A1:A2)',status:'draft',channels:['sms','email'],createdAt:new Date('2026-12-03Z'),dispatchedAt:null,recipientsTargeted:2,excludedRecipients:1,queued:2,sent:0,delivered:0,failed:0,unknown:0,providers:[]}]})};
  const result=await new ReportsService(db).exportCsv('owner-id','2026-12-01','2026-12-07');
  assert.match(result.fileName,/2026-12-01-2026-12-07\.csv$/);
  assert.ok(result.content.includes(`"'=SUM(A1:A2)"`));
  assert.match(result.content,/"2","1","2","0","0","0","0"/);
  assert.equal(csvCell('safe,"value"'),'"safe,""value"""');
});

test('reports API endpoints require the authenticated API guard', () => {
  assert.ok(Reflect.getMetadata(GUARDS_METADATA, ReportsController)?.length);
});
