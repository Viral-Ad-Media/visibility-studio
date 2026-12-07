import {it,expect,vi,beforeEach} from 'vitest';
const state=vi.hoisted(()=>({attempts:1,spent:5,run:vi.fn(),research:vi.fn(),alert:vi.fn(),writes:[] as string[]}));
vi.mock('../lib/db',()=>{
 const db:any={prepare:(sql:string)=>({all:async()=>[],get:async()=>{
 if(sql.includes('vis_claim_job_v2')) return {id:4,account_id:2,type:'audit_business',attempts:state.attempts,status:'running',payload:'{"audit_id":1,"name":"Business"}'};
 if(sql.includes('AS spent')) return {spent:state.spent};
 if(sql.includes('SELECT status, attempts')) return {status:'running',attempts:state.attempts};
 if(sql.includes('COUNT(*)')) return {n:1};
 if(sql.includes('FROM vis_audits WHERE id=?')) return {id:1};
 throw new Error('Unexpected test query: '+sql);
 },run:async(...args:unknown[])=>{state.writes.push(sql);return state.run(...args);}}),transaction:async(fn:any)=>fn(db)};
 return {serviceDb:db};
});
vi.mock('../lib/engine/auditBusiness',()=>({runAuditBusiness:state.research}));
vi.mock('../lib/alerts',()=>({alertJobFailed:state.alert}));
import {runWorkerLoop} from '../lib/engine/worker';
beforeEach(()=>{state.attempts=1;state.spent=5;state.writes=[];state.run.mockReset();state.research.mockReset();state.alert.mockReset();});
it('stops additional provider research at the per-audit completed-usage budget',async()=>{
 expect(await runWorkerLoop()).toEqual({processed:0});
 expect(state.research).not.toHaveBeenCalled();
 expect(state.run.mock.calls[0][0]).toContain('budget reached');
 // A spending guard doing its job is nothing to alert the operator about.
 expect(state.alert).not.toHaveBeenCalled();
});
it('does not call the provider when an exhausted job lease is reclaimed',async()=>{
 state.attempts=3;state.spent=0;
 expect(await runWorkerLoop()).toEqual({processed:0});
 expect(state.research).not.toHaveBeenCalled();
 expect(state.run.mock.calls[0][0]).toContain('retry limit');
 expect(state.alert.mock.calls).toEqual([[expect.objectContaining({id:4,type:'audit_business',account_id:2}),'Provider retry limit reached']]);
});
it('retries a failed job without alerting, then alerts once it has failed for good',async()=>{
 state.spent=0;
 state.research.mockRejectedValue(new Error('529 {"type":"error","error":{"type":"overloaded_error"}}'));
 expect(await runWorkerLoop()).toEqual({processed:0});
 expect(state.research).toHaveBeenCalledOnce();
 expect(state.writes).toHaveLength(1);
 expect(state.writes[0]).toContain("status='pending'");
 expect(state.alert).not.toHaveBeenCalled();

 state.attempts=2;state.writes=[];
 expect(await runWorkerLoop()).toEqual({processed:0});
 expect(state.writes[0]).toContain("status='error'");
 expect(state.alert).toHaveBeenCalledOnce();
 expect(state.alert.mock.calls[0][1]).toContain('overloaded_error');
});
