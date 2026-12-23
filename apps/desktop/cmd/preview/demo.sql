WITH projects(id,name,color,n) AS (VALUES ('atlas','Atlas','#4285ef',0),('beacon','Beacon','#ef8742',1),('harbor','Harbor','#35ab80',2))
INSERT INTO projects(id,data)
SELECT id,json_object('id',id,'path',root||separator||name,'kind','git','displayName',name,'badgeColor',color,'sortOrder',n,'addedAt',stamp) FROM projects CROSS JOIN fixture;

WITH rows(id,project,name,branch,folder,parent,pinned,sleeping) AS (VALUES
 ('atlas-main','atlas','Atlas','main','Atlas','',0,0),
 ('pagination','atlas','Pagination','pagination','pagination','',1,0),
 ('retry-checks','atlas','Retry checks','retry-checks','retry-checks','pagination',0,0),
 ('archive','atlas','Archive','archive','archive','',0,1),
 ('beacon-main','beacon','Beacon','main','Beacon','',0,0),
 ('harbor-main','harbor','Harbor','main','Harbor','',0,0))
INSERT INTO workspaces(id,data)
SELECT id,json_object('id',id,'projectId',project,'displayName',name,'branch',branch,'path',root||separator||folder,
 'kind',iif(branch='main','primary','worktree'),'isMain',json(iif(branch='main','true','false')),
 'parentId',parent,'isPinned',json(iif(pinned,'true','false')),'isSleeping',json(iif(sleeping,'true','false')),
 'isArchived',json('false'),'baseRef','main','setupState','ready','lastActivityAt',stamp,'createdAt',stamp,
 'linkedItems',json(iif(id='pagination','[{"provider":"Linear","type":"issue","identifier":"ATL-42","title":"Paginate search results"}]','[]')))
FROM rows CROSS JOIN fixture;

WITH chats(id,ws,title,provider,model,status) AS (VALUES
 ('search','pagination','Paginate search results','codex','gpt-5.5','running'),
 ('checks','retry-checks','Review retry policy','claude','opus','waiting_approval'))
INSERT INTO threads(id,workspace_id,repo,worktree,branch,title,provider,model,status,settings_json,created_at,updated_at)
SELECT id,ws,root||separator||'Atlas',root||separator||ws,ws,title,provider,model,status,json_object('effort','high','mode',CASE WHEN id='checks' THEN 'ask' ELSE 'full-access' END),stamp,stamp FROM chats CROSS JOIN fixture;

UPDATE threads SET usage_json='{"contextTokens":68000,"contextWindow":100000}' WHERE id='search';

INSERT INTO turns(id,thread_id,turn_index,status,started_at,working_at) SELECT 'turn-'||id,id,1,'running',stamp,stamp FROM threads CROSS JOIN fixture;
INSERT INTO items(id,thread_id,turn_id,seq_order,kind,status,payload_json) VALUES
 ('prompt','search','turn-search',1,'user_message','completed','{"text":"Paginate the search results and check the default page size."}'),
 ('cmd','search','turn-search',2,'command','completed','{"command":"cat index.ts","output":"export const pageSize = 20;","exitCode":0}'),
 ('change','search','turn-search',3,'file_change','completed','{"changes":[{"path":"index.ts","kind":"modified","diff":"-export const pageSize = 20;\n+export const pageSize = 50;"}]}'),
 ('answer','search','turn-search',4,'assistant_message','completed','{"text":"I updated the page size to 50. I am checking the pagination tests."}'),
 ('question-prompt','checks','turn-checks',5,'user_message','completed','{"text":"Review the retry policy."}'),
 ('question','checks','turn-checks',6,'approval','in_progress','{"kind":"question","requestId":"choice","summary":"Retry failed checks automatically?"}');
INSERT INTO approvals(id,thread_id,turn_id,item_id,kind,summary,options_json,created_at) SELECT 'choice','checks','turn-checks','question','question','Retry failed checks automatically?','["Yes","No"]',stamp FROM fixture;
INSERT INTO queue(id,thread_id,prompt,created_at) SELECT 'follow-up','search','Also check the last page.',stamp FROM fixture;
INSERT INTO activity(id,workspace_id,thread_id,kind,title,body,created_at,tab_id) SELECT 'approval:choice','retry-checks','checks','question','Review retry policy','Retry failed checks automatically?',stamp,'chat:checks' FROM fixture;

INSERT INTO settings(key,value,updated_at) SELECT 'app',json_set('{"provider":"codex","agentDashboard":true,"themeMode":"system","hiddenStatusSegments":[],"terminalCursorBlink":false,"onboarding":{"done":true,"step":4,"completed":[0,1,2,3,4]}}','$.terminalShell',shell,'$.terminalShellArgs',iif(shell='','','-l')),stamp FROM fixture WHERE true ON CONFLICT(key) DO UPDATE SET value=excluded.value;

WITH tabs(id,type,entity,label,n) AS (VALUES ('chat:search','agent-session','search','Paginate search results',0),('terminal','terminal','atlas-shell','Terminal',1),('file','editor','index.ts','index.ts',2))
INSERT INTO workspace_layouts(workspace_id,layout_json,updated_at)
SELECT 'pagination',json_object('root',json_object('type','leaf','groupId','main'),'activeGroupId','main','groups',json_array(json_object('id','main','worktreeId','pagination','activeTabId','chat:search','tabOrder',json_group_array(id))),'tabs',json_group_array(json_object('id',id,'groupId','main','worktreeId','pagination','contentType',type,'entityId',entity,'label',label,'createdAt',1796378400000,'sortOrder',n))),stamp FROM tabs CROSS JOIN fixture;

WITH reviews(id,n,failed) AS (VALUES ('pagination',42,0),('retry-checks',43,1))
UPDATE workspaces SET data=json_set(data,'$.review',json_object('provider','GitHub','number',n,'state','Open','url','https://github.com/example/atlas/pull/'||n,'failureId',iif(failed,'GitHub-43-0',''),'checks',json_object('passed',1-failed,'failed',failed,'pending',0)))
FROM reviews WHERE workspaces.id=reviews.id;
INSERT INTO activity(id,workspace_id,kind,title,body,created_at)
SELECT 'checks.failed:retry-checks:GitHub-43-0','retry-checks','checks.failed','Retry checks','Unit tests failed',stamp FROM fixture;
