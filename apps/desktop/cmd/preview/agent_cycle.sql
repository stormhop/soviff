WITH chats(id,title,provider,model,status,meta) AS (VALUES
 ('cyc-live','Run the pagination tests','codex','gpt-5.5','running','{}'),
 ('cyc-think','Plan the cache layer','claude','opus','running','{}'),
 ('cyc-approval','Install the test runner','claude','opus','waiting_approval','{}'),
 ('cyc-question','Pick the retry budget','codex','gpt-5.5','waiting_approval','{}'),
 ('cyc-retry','Fix the flaky upload test','codex','gpt-5.5','running','{}'),
 ('cyc-errors','Migrate the settings store','codex','gpt-5.5','failed','{}'),
 ('cyc-limit','Refactor the router','claude','opus','paused','{"usageLimitResetAt":"__RESET__","usageLimitWindow":"session"}'),
 ('cyc-done','Tidy the search module','codex','gpt-5.5','stopped','{}'),
 ('cyc-queue','Update the changelog','codex','gpt-5.5','running','{}'),
 ('cyc-mail','Coordinate the release checks','claude','opus','completed','{}'),
 ('cyc-worker','Build verification','codex','gpt-5.5','idle','{}'),
 ('cyc-long','Audit every package script','codex','gpt-5.5','completed','{}'),
 ('cyc-plan','Plan the parser rewrite','claude','opus','waiting_approval','{}'),
 ('cyc-agents','Audit the parser with subagents','claude','opus','waiting_approval','{}'),
 ('cyc-quota','Summarize the release notes','codex','gpt-5.5','failed','{"usageLimitResetAt":"__PAST__","usageLimitWindow":"session"}'))
INSERT INTO threads(id,workspace_id,repo,worktree,branch,title,provider,model,status,settings_json,meta_json,created_at,updated_at)
SELECT id,'harbor-main',root||separator||'Harbor',root||separator||'Harbor','main',title,provider,model,status,json_object('effort','high','mode','full-access'),
 replace(replace(meta,'__RESET__',strftime('%Y-%m-%dT%H:%M:%SZ','now','+95 minutes')),'__PAST__',strftime('%Y-%m-%dT%H:%M:%SZ','now','-5 minutes')),stamp,stamp FROM chats CROSS JOIN fixture;

WITH rows(id,thread,n,status,start,finish) AS (VALUES
 ('cyc-live-1','cyc-live',1,'running','-42 seconds',''),
 ('cyc-think-1','cyc-think',1,'running','-9 seconds',''),
 ('cyc-approval-1','cyc-approval',1,'running','-20 seconds',''),
 ('cyc-question-1','cyc-question',1,'running','-14 seconds',''),
 ('cyc-retry-1','cyc-retry',1,'running','-75 seconds',''),
 ('cyc-errors-1','cyc-errors',1,'failed','-50 minutes','-49 minutes'),
 ('cyc-errors-2','cyc-errors',2,'failed','-40 minutes','-39 minutes'),
 ('cyc-errors-3','cyc-errors',3,'failed','-30 minutes','-29 minutes'),
 ('cyc-errors-4','cyc-errors',4,'failed','-20 minutes','-19 minutes'),
 ('cyc-errors-5','cyc-errors',5,'failed','-10 minutes','-9 minutes'),
 ('cyc-limit-1','cyc-limit',1,'paused','-6 minutes','-4 minutes'),
 ('cyc-done-1','cyc-done',1,'completed','-30 minutes','-28 minutes'),
 ('cyc-done-2','cyc-done',2,'stopped','-5 minutes','-5 minutes'),
 ('cyc-queue-1','cyc-queue',1,'running','-31 seconds',''),
 ('cyc-mail-1','cyc-mail',1,'completed','-40 minutes','-39 minutes'),
 ('cyc-mail-2','cyc-mail',2,'completed','-20 minutes','-20 minutes'),
 ('cyc-mail-3','cyc-mail',3,'completed','-3 minutes','-3 minutes'),
 ('cyc-long-1','cyc-long',1,'completed','-12 minutes','-9 minutes'),
 ('cyc-plan-1','cyc-plan',1,'running','-25 seconds',''),
 ('cyc-agents-1','cyc-agents',1,'running','-3 minutes',''),
 ('cyc-quota-1','cyc-quota',1,'failed','-40 minutes','-39 minutes'))
INSERT INTO turns(id,thread_id,turn_index,status,started_at,working_at,ended_at)
SELECT id,thread,n,status,strftime('%Y-%m-%dT%H:%M:%SZ','now',start),strftime('%Y-%m-%dT%H:%M:%SZ','now',start),
 CASE WHEN finish='' THEN '' WHEN id='cyc-done-2' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now','-5 minutes','+7 seconds') WHEN id='cyc-mail-2' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now','-20 minutes','+18 seconds') WHEN id='cyc-mail-3' THEN strftime('%Y-%m-%dT%H:%M:%SZ','now','-3 minutes','+12 seconds') ELSE strftime('%Y-%m-%dT%H:%M:%SZ','now',finish) END
FROM rows;

INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) VALUES
 ('qa1','cyc-quota','cyc-quota-1',1,'user_message','completed','{"text":"Summarize the release notes."}'),
 ('qa2','cyc-quota','cyc-quota-1',2,'error','completed','{"message":"You have hit your session limit.","code":"usage_limit","failureKind":"usageLimitReached","window":"session"}'),
 ('l1','cyc-live','cyc-live-1',1,'user_message','completed','{"text":"Run the pagination tests and fix what fails."}'),
 ('l2','cyc-live','cyc-live-1',2,'reasoning','completed','{"text":"The page size changed, so the snapshot tests probably need new fixtures.","durationMs":4000}'),
 ('l3','cyc-live','cyc-live-1',3,'command','completed','{"command":"rg pageSize src","output":"src/index.ts:3:export const pageSize = 50;","exitCode":0,"durationMs":180}'),
 ('l4','cyc-live','cyc-live-1',4,'file_change','completed','{"changes":[{"path":"src/index.test.ts","kind":"modified","diff":"-expect(page).toHaveLength(20);\n+expect(page).toHaveLength(50);","added":1,"deleted":1}]}'),
 ('l5','cyc-live','cyc-live-1',5,'assistant_message','completed','{"text":"I updated the expected page length. Running the suite now."}'),
 ('l6','cyc-live','cyc-live-1',6,'command','in_progress','{"command":"npm test -- pagination","output":"PASS src/index.test.ts\nRUNS src/search.test.ts"}'),
 ('t1','cyc-think','cyc-think-1',1,'user_message','completed','{"text":"Plan a cache layer for the search API."}'),
 ('t2','cyc-think','cyc-think-1',2,'reasoning','in_progress','{"text":"The search API is read-heavy. An LRU keyed by the normalized query would cover most hits; invalidation can follow the index version."}'),
 ('a1','cyc-approval','cyc-approval-1',1,'user_message','completed','{"text":"Install the test runner and run it once."}'),
 ('a2','cyc-approval','cyc-approval-1',2,'assistant_message','completed','{"text":"The project has no test runner yet. I will add Vitest."}'),
 ('a3','cyc-approval','cyc-approval-1',3,'approval','in_progress','{"kind":"command","requestId":"cmd","summary":"Run npm install","command":"npm install --save-dev vitest"}'),
 ('q1','cyc-question','cyc-question-1',1,'user_message','completed','{"text":"Add retries to the upload client."}'),
 ('q2','cyc-question','cyc-question-1',2,'approval','in_progress','{"kind":"question","requestId":"budget","summary":"How many retries should the upload client make?"}'),
 ('r1','cyc-retry','cyc-retry-1',1,'user_message','completed','{"text":"Fix the flaky upload test."}'),
 ('r2','cyc-retry','cyc-retry-1',2,'command','completed','{"command":"npm test -- upload","output":"1 failed","exitCode":0,"durationMs":2400}'),
 ('r3','cyc-retry','cyc-retry-1',3,'status','completed','{"kind":"retry","label":"Retrying request","detail":"attempt 2 of 5 · stream disconnected before completion: error sending request"}'),
 ('r4','cyc-retry','cyc-retry-1',4,'assistant_message','in_progress','{"text":""}'),
 ('e1','cyc-errors','cyc-errors-1',1,'user_message','completed','{"text":"Migrate the settings store to SQLite."}'),
 ('e2','cyc-errors','cyc-errors-1',2,'error','completed','{"message":"Not logged in · Please run codex login","code":"auth_required","failureKind":"notSignedIn"}'),
 ('e3','cyc-errors','cyc-errors-2',1,'user_message','completed','{"text":"Try again."}'),
 ('e4','cyc-errors','cyc-errors-2',2,'error','completed','{"message":"Upstream closed the stream before the response finished.","code":"transient","details":"stream error: stream disconnected before completion"}'),
 ('e5','cyc-errors','cyc-errors-3',1,'user_message','completed','{"text":"Continue with the migration."}'),
 ('e6','cyc-errors','cyc-errors-3',2,'error','completed','{"message":"","code":"context_full","failureKind":"contextFull","details":"context_length_exceeded: 272000 tokens"}'),
 ('e7','cyc-errors','cyc-errors-4',1,'user_message','completed','{"text":"Use a smaller model for this step."}'),
 ('e8','cyc-errors','cyc-errors-4',2,'error','completed','{"message":"model not found","code":"model_unavailable","failureKind":"modelUnavailable"}'),
 ('e9','cyc-errors','cyc-errors-5',1,'user_message','completed','{"text":"Finish the migration."}'),
 ('e10','cyc-errors','cyc-errors-5',2,'command','completed','{"command":"go test ./internal/store","output":"ok","exitCode":0,"durationMs":3100}'),
 ('e11','cyc-errors','cyc-errors-5',3,'error','completed','{"message":"codex exited with status 137","code":"provider_exited","failureKind":"providerExited","details":"signal: killed"}'),
 ('u1','cyc-limit','cyc-limit-1',1,'user_message','completed','{"text":"Refactor the router into feature modules."}'),
 ('u2','cyc-limit','cyc-limit-1',2,'assistant_message','completed','{"text":"I split the routes into three modules and was moving the guards."}'),
 ('u3','cyc-limit','cyc-limit-1',3,'error','completed','{"message":"You have hit your session limit.","code":"usage_limit","failureKind":"usageLimitReached","window":"session"}'),
 ('d1','cyc-done','cyc-done-1',1,'user_message','completed','{"text":"Tidy the search module and keep the public API."}'),
 ('d2','cyc-done','cyc-done-1',2,'reasoning','completed','{"text":"Two helpers duplicate the query normalization.","durationMs":6000}'),
 ('d3','cyc-done','cyc-done-1',3,'read','completed','{"path":"src/search.ts","durationMs":40}'),
 ('d4','cyc-done','cyc-done-1',4,'file_change','completed','{"changes":[{"path":"src/search.ts","kind":"modified","diff":"-function norm(q) { return q.trim(); }\n+export const normalize = (q: string) => q.trim().toLowerCase();","added":12,"deleted":19},{"path":"src/search.test.ts","kind":"modified","diff":"+it(\"normalizes case\", () => {});","added":8,"deleted":0}]}'),
 ('d4a','cyc-done','cyc-done-1',5,'reasoning','completed','{"text":"","durationMs":900}'),
 ('d4b','cyc-done','cyc-done-1',6,'command','failed','{"command":"npm test -- search","output":"FAIL src/search.test.ts\n  normalizes case","exitCode":1,"durationMs":3100}'),
 ('d5','cyc-done','cyc-done-1',7,'command','completed','{"command":"npm test -- search","output":"Tests: 14 passed","exitCode":0,"durationMs":5200}'),
 ('d6','cyc-done','cyc-done-1',8,'assistant_message','completed','{"text":"I merged the duplicated normalization into `normalize` and kept the exported API unchanged. All 14 search tests pass."}'),
 ('d7','cyc-done','cyc-done-2',1,'user_message','completed','{"text":"Now rename the module to query."}'),
 ('d8','cyc-done','cyc-done-2',2,'command','completed','{"command":"git mv src/search.ts src/query.ts","output":"","exitCode":0,"durationMs":60}'),
 ('k1','cyc-queue','cyc-queue-1',1,'user_message','completed','{"text":"Update the changelog for the pagination work."}'),
 ('k2','cyc-queue','cyc-queue-1',2,'read','completed','{"path":"CHANGELOG.md","durationMs":30}'),
 ('k3','cyc-queue','cyc-queue-1',3,'file_change','in_progress','{"changes":[{"path":"CHANGELOG.md","kind":"modified"}]}'),
 ('m1','cyc-mail','cyc-mail-1',1,'user_message','completed','{"text":"Run the release checks with two workers."}'),
 ('m2','cyc-mail','cyc-mail-1',2,'assistant_message','completed','{"text":"I dispatched Build verification and Docs review."}'),
 ('m3','cyc-mail','cyc-mail-2',1,'user_message','completed','{"text":"[Soviff mail · worker_done] Build passes on main\nFrom: cyc-worker · Run: run-1 · Message: mail-1 · Dispatch: dispatch-1\n\nThe build and unit tests pass. No changes were needed."}'),
 ('m4','cyc-mail','cyc-mail-2',2,'assistant_message','completed','{"text":"Build verification is done. Waiting for Docs review."}'),
 ('m5','cyc-mail','cyc-mail-3',1,'user_message','completed','{"text":"[Soviff mail · escalation] Worker finished its turn without a report\nFrom: cyc-worker · Run: run-1 · Message: mail-2 · Dispatch: dispatch-2\n\nThe worker ended its turn without sending worker_done. If it is idle on purpose, leave it: its later idle turns are not reported until you write to it.\n\nLast output:\nI checked the docs links; two are broken."}'),
 ('m6','cyc-mail','cyc-mail-3',2,'assistant_message','completed','{"text":"Docs review stopped without a report. I asked it to send the two broken links."}');

INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) VALUES
 ('g0','cyc-long','cyc-long-1',1,'user_message','completed','{"text":"Run every package script and fix what breaks."}'),
 ('g70','cyc-long','cyc-long-1',70,'file_change','completed','{"changes":[{"path":"packages/core/src/index.ts","kind":"modified","diff":"@@ -40,3 +40,4 @@\n export function start() {\n-  return run();\n+  const result = run();\n+  return result;\n }\n@@ -118,2 +119,2 @@\n-export const VERSION = \"1.0\";\n+export const VERSION = \"1.1\";\n"}]}'),
 ('g71','cyc-long','cyc-long-1',71,'assistant_message','completed','{"text":"All 60 package scripts pass after the version bump."}'),
 ('p0','cyc-plan','cyc-plan-1',1,'user_message','completed','{"text":"Plan how to rewrite the parser."}'),
 ('s1','cyc-agents','cyc-agents-1',1,'user_message','completed','{"text":"Audit the parser. Use subagents for the tokenizer and the tests."}'),
 ('s2','cyc-agents','cyc-agents-1',2,'assistant_message','completed','{"text":"I will split the audit between two subagents and keep the dev server running."}'),
 ('s3','cyc-agents','cyc-agents-1',3,'subagent','completed','{"id":"agent-a","name":"Map the tokenizer","agentType":"Explore","prompt":"Read the tokenizer and list every token kind with the function that produces it.","status":"completed","durationMs":42000,"tokenCount":18400,"toolUses":4,"result":"The tokenizer has **11 token kinds**. Numbers and identifiers share `scanWord`, which is why `1abc` parses as one token.","steps":[{"id":"a1","kind":"message","title":"Starting with the token kinds in parser/token.go.","status":"completed"},{"id":"a2","kind":"read","title":"parser/token.go","status":"completed","durationMs":40},{"id":"a3","kind":"search","title":"func scan","detail":"parser","status":"completed","durationMs":120},{"id":"a4","kind":"read","title":"parser/scan.go","status":"completed","durationMs":35}]}'),
 ('s4','cyc-agents','cyc-agents-1',4,'subagent','in_progress','{"id":"agent-b","name":"Run the parser tests","agentType":"general-purpose","prompt":"Run the parser tests and report failures with the input that triggers them.","status":"working","needsYou":true,"taskId":"task-b","durationMs":64000,"tokenCount":9100,"toolUses":3,"steps":[{"id":"b1","kind":"message","title":"I will run the parser package tests first.","status":"completed"},{"id":"b2","kind":"read","title":"parser/parser_test.go","status":"completed","durationMs":30},{"id":"b3","kind":"command","title":"go test ./parser/...","status":"running"}]}'),
 ('s5','cyc-agents','cyc-agents-1',5,'command','in_progress','{"command":"npm run dev","background":true,"taskId":"task-c","output":"Command running in background with ID: task-c"}');
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<60)
INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json)
SELECT 'g'||(i+100),'cyc-long','cyc-long-1',i+1,'command','completed',json_object('command','npm run check:'||i,'output','ok '||i,'exitCode',0,'durationMs',120) FROM n;
INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,tool,summary,options_json,meta_json,created_at) SELECT 'plan','cyc-plan','cyc-plan-1','','plan','ExitPlanMode','Review implementation plan','[]',json_object('subject',json_object('kind','plan','text','1. Split the tokenizer from the parser.
2. Add golden tests for every grammar rule.
3. Swap the old entry point behind a flag.','filePath','plans/parser.md')),stamp FROM fixture;
INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,tool,summary,command,options_json,meta_json,created_at) SELECT 'agent-cmd','cyc-agents','cyc-agents-1','s6','tool_permission','Bash','Allow Bash?','go test ./parser/...','["allow","deny","always"]',json_object('displayName','Bash','agent','Run the parser tests','agentItemId','s4'),stamp FROM fixture;
INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,summary,command,options_json,created_at) SELECT 'cmd','cyc-approval','cyc-approval-1','a3','command','Run npm install','npm install --save-dev vitest','[]',stamp FROM fixture;
INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,summary,options_json,created_at) SELECT 'budget','cyc-question','cyc-question-1','q2','question','How many retries should the upload client make?','["Three","Five","Until the request times out"]',stamp FROM fixture;
INSERT INTO queue(id,thread_id,prompt,created_at) SELECT 'cyc-q1','cyc-queue','Also mention the new page size default.',stamp FROM fixture;
INSERT INTO queue(id,thread_id,prompt,created_at) SELECT 'cyc-q2','cyc-queue','Then open a pull request.',strftime('%Y-%m-%dT%H:%M:%SZ',stamp,'+1 second') FROM fixture;

INSERT INTO checkpoints(id,thread_id,turn_id,phase,ref,commit_hash,created_at) SELECT 'cyc-cp','cyc-done','cyc-done-1','after','refs/soviff/cyc-done-1','0000000000000000000000000000000000000000',stamp FROM fixture;
INSERT INTO checkpoint_details(id,payload) SELECT 'cyc-cp',json_object('id','cyc-cp','threadId','cyc-done','turnId','cyc-done-1','phase','after','ref','refs/soviff/cyc-done-1','commit','0000000000000000000000000000000000000000','createdAt',stamp,
 'files',json('[{"path":"src/search.ts","status":"M","added":12,"deleted":19},{"path":"src/search.test.ts","status":"M","added":8,"deleted":0},{"path":"src/legacy-search.ts","status":"D","added":0,"deleted":41}]')) FROM fixture;
UPDATE turns SET checkpoint_after='refs/soviff/cyc-done-1' WHERE id='cyc-done-1';

WITH tabs(id,entity,label,n) AS (VALUES
 ('chat:cyc-live','cyc-live','Run the pagination tests',0),
 ('chat:cyc-think','cyc-think','Plan the cache layer',1),
 ('chat:cyc-approval','cyc-approval','Install the test runner',2),
 ('chat:cyc-question','cyc-question','Pick the retry budget',3),
 ('chat:cyc-retry','cyc-retry','Fix the flaky upload test',4),
 ('chat:cyc-errors','cyc-errors','Migrate the settings store',5),
 ('chat:cyc-limit','cyc-limit','Refactor the router',6),
 ('chat:cyc-done','cyc-done','Tidy the search module',7),
 ('chat:cyc-queue','cyc-queue','Update the changelog',8),
 ('chat:cyc-mail','cyc-mail','Coordinate the release checks',9),
 ('chat:cyc-long','cyc-long','Audit every package script',10),
 ('chat:cyc-plan','cyc-plan','Plan the parser rewrite',11),
 ('chat:cyc-agents','cyc-agents','Audit the parser with subagents',12),
 ('chat:cyc-quota','cyc-quota','Summarize the release notes',13))
INSERT INTO workspace_layouts(workspace_id,layout_json,updated_at)
SELECT 'harbor-main',json_object('root',json_object('type','leaf','groupId','main'),'activeGroupId','main','groups',json_array(json_object('id','main','worktreeId','harbor-main','activeTabId','chat:cyc-live','tabOrder',json_group_array(id))),'tabs',json_group_array(json_object('id',id,'groupId','main','worktreeId','harbor-main','contentType','agent-session','entityId',entity,'label',label,'createdAt',1796378400000,'sortOrder',n))),stamp FROM tabs CROSS JOIN fixture;
