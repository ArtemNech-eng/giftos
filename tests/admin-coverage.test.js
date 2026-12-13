const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const code=fs.readFileSync('admin-ui.js','utf8').split('(() => {')[0];
const context=vm.createContext({});vm.runInContext(code,context);
const flags=(product,price)=>context.adminCoverageFlags(product,price);

test('unassigned levels are attention items, not unpublished assigned products',()=>{
 const f=flags(null,300);assert.equal(f.unassigned,true);assert.equal(f.unpublished,false);assert.equal(f.attention,true);
});
test('draft, publication, withdrawal, new changes and current price are classified independently',()=>{
 const ready={has_draft:1,publication_revision:1,publication_withdrawn:0,publication_outdated:0,price:300};
 assert.equal(flags(ready,300).attention,false);
 assert.equal(flags({...ready,has_draft:0},300).noDraft,true);
 assert.equal(flags({...ready,publication_revision:null},300).unpublished,true);
 assert.equal(flags({...ready,publication_withdrawn:1,publication_outdated:1},300).unpublished,true);
 assert.equal(flags({...ready,publication_withdrawn:1,publication_outdated:1},300).outdated,false);
 assert.equal(flags({...ready,publication_outdated:1},300).outdated,true);
 assert.equal(flags({...ready,price:null},300).price,true);
 assert.equal(flags({...ready,price:400},300).price,true);
});

test('rollup counts each affected chest once and keeps networks and prices separate',()=>{
 const product={id:7,price:300,has_draft:0,publication_revision:null,publication_withdrawn:0,publication_outdated:0};
 const summary={networks:[{id:1,matrix_type:'start'},{id:2,matrix_type:'scale'}],products:[product],assignments:[{network_id:1,level:1,product_id:7},{network_id:2,level:1,product_id:7}],level_prices:{start:Array(12).fill(300),scale:Array(12).fill(35000)}};
 const rows=context.adminCoverageRollup(summary);
 assert.equal(rows[0].counts.attention,12);assert.equal(rows[0].counts.unassigned,11);
 assert.equal(rows[0].counts.noDraft,1);assert.equal(rows[0].counts.unpublished,1);assert.equal(rows[0].counts.price,0);
 assert.equal(rows[1].counts.attention,12);assert.equal(rows[1].counts.price,1);
});

test('moderation search and filters match status, category and text without including contacts',()=>{
 const rows=[{title:'Коучинг',author:'Анна',description:'Личные цели',category:'coaching',status:'pending',contact:'secret'}, {title:'Курс',author:'Борис',description:'Развитие',category:'education',status:'approved',contact:'secret'}];
 const filter=(q,status='all',category='all')=>context.filterSponsorListings(rows,q,status,category).map(x=>x.title).join(',');
 assert.equal(filter('  АННА  '),'Коучинг');assert.equal(filter('развитие'),'Курс');assert.equal(filter('','pending','coaching'),'Коучинг');
 assert.equal(filter('','approved','coaching'),'');assert.equal(filter('secret'),'');
});

test('sponsor edit comparison includes exactly the modified fields without markup interpretation',()=>{
 const first={title:'Курс',author:'Анна',category:'education',description:'Текст',contact:'Пример'};
 const later={...first,title:'<script>text</script>',category:'other'};
 const diff=context.sponsorFieldChanges(first,later);
 assert.equal(diff.length,2);assert.equal(diff[0].key,'title');assert.equal(diff[0].before,'Курс');assert.equal(diff[0].after,'<script>text</script>');assert.equal(diff[1].key,'category');
 assert.equal(context.sponsorFieldChanges(first,{...first}).length,0);
});

test('copying an archived sponsor version only proposes editable fields, not moderation state',()=>{
 const version={revision:4,title:'T',author:'A',category:'education',description:'D',contact:'C',status:'approved',actor:'Admin',source:'edit'};
 const fields=context.sponsorVersionFields(version);
 assert.deepEqual(JSON.parse(JSON.stringify(fields)),{title:'T',author:'A',category:'education',description:'D',contact:'C'});
 assert.equal('revision' in fields,false);assert.equal('status' in fields,false);
});

test('archive filter separates archived listings from active moderation statuses',()=>{
 const rows=[{title:'Archived',author:'A',description:'D',category:'other',status:'pending',archived:1},{title:'Active',author:'B',description:'D',category:'other',status:'pending',archived:0}];
 assert.equal(context.filterSponsorListings(rows,'','archived','all')[0].title,'Archived');
 assert.equal(context.filterSponsorListings(rows,'','pending','all')[0].title,'Active');
 assert.equal(context.filterSponsorListings(rows,'','all','all').length,2);
});

test('private showcase selection excludes unapproved and archived cards',()=>{
 const rows=[{title:'Ready',author:'A',description:'One',status:'approved',category:'other',archived:0},{title:'Archived',author:'B',description:'Two',status:'approved',category:'other',archived:1},{title:'Pending',author:'C',description:'Three',status:'pending',category:'other',archived:0},{title:'Rejected',author:'D',description:'Four',status:'rejected',category:'other',archived:0}];
 assert.deepEqual(Array.from(context.filterSponsorListings(rows,'','approved','all'),x=>x.title),['Ready']);
 assert.equal(context.filterSponsorListings(rows,'ready','approved','education').length,0);
});

test('virtual report filters combine status, listing state and exact numeric IDs without exposing removed titles',()=>{
 const rows=[{id:12,listing_id:40,listing_title:'Мастерская',listing_removed:0,status:'new'},{id:13,listing_id:41,listing_title:'',listing_removed:1,status:'new'},{id:14,listing_id:40,listing_title:'Мастерская',listing_removed:0,status:'closed'}];
 const ids=(q='',status='all',listing='all')=>Array.from(context.filterSponsorReports(rows,q,status,listing),x=>x.id).join(',');
 assert.equal(ids(' МАСТЕР ', 'new','active'),'12');assert.equal(ids('40'),'12,14');assert.equal(ids('4'),'');
 assert.equal(ids('13','all','removed'),'13');assert.equal(ids('','new','removed'),'13');assert.equal(ids('','closed','removed'),'');
});

test('listing-specific report view cannot match another listing by report ID',()=>{
 const rows=[{id:40,listing_id:41,listing_title:'A',listing_removed:0,status:'new'},{id:12,listing_id:40,listing_title:'B',listing_removed:0,status:'closed'},{id:13,listing_id:40,listing_title:'',listing_removed:1,status:'new'}];
 const ids=(q,status,listing,id)=>Array.from(context.filterSponsorReports(rows,q,status,listing,id),x=>x.id).join(',');
 assert.equal(ids('','all','all',40),'12,13');assert.equal(ids('40','all','all',40),'12,13');assert.equal(ids('','new','removed',40),'13');
 assert.equal(ids('','all','all',null),'40,12,13');
});

test('listing report filter distinguishes open, closed-only and no reports including archives',()=>{
 const rows=[
  {title:'Открыто',author:'А',description:'Т',category:'other',status:'pending',archived:0,report_new_count:1,report_reviewing_count:0,report_closed_count:1},
  {title:'На рассмотрении',author:'Б',description:'Т',category:'other',status:'approved',archived:1,report_new_count:0,report_reviewing_count:1,report_closed_count:0},
  {title:'Закрыто',author:'В',description:'Т',category:'other',status:'approved',archived:0,report_new_count:0,report_reviewing_count:0,report_closed_count:2},
  {title:'Нет',author:'Г',description:'Т',category:'other',status:'pending',archived:0,report_new_count:0,report_reviewing_count:0,report_closed_count:0}
 ];
 const names=(filter,status='all')=>Array.from(context.filterSponsorListings(rows,'',status,'all',filter),x=>x.title).join(',');
 assert.equal(names('open'),'Открыто,На рассмотрении');assert.equal(names('open','archived'),'На рассмотрении');
 assert.equal(names('closed_only'),'Закрыто');assert.equal(names('none'),'Нет');assert.equal(names('all','pending'),'Открыто,Нет');
 assert.equal(context.filterSponsorListings(rows,'','all','all').length,4);
});

test('report category filtering and date ordering preserve ties and leave source unchanged',()=>{
 const rows=[{id:1,listing_id:9,listing_title:'A',listing_removed:0,status:'new',category:'spam',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-04T00:00:00Z'},
 {id:2,listing_id:9,listing_title:'A',listing_removed:0,status:'closed',category:'other',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-02T00:00:00Z'},
 {id:3,listing_id:9,listing_title:'A',listing_removed:0,status:'new',category:'spam',created_at:'invalid',updated_at:'invalid'}];
 const ids=items=>Array.from(items,x=>x.id).join(',');
 assert.equal(ids(context.filterSponsorReports(rows,'','new','all',9,'spam')),'1,3');
 assert.equal(ids(context.sortSponsorReports(rows,'newest')),'2,1,3');assert.equal(ids(context.sortSponsorReports(rows,'oldest')),'1,2,3');
 assert.equal(ids(context.sortSponsorReports(rows,'updated')),'1,2,3');assert.equal(ids(rows),'1,2,3');
});

test('saving a report note does not erase newer text typed during the request',()=>{
 const notes=new Map([[1,'Первая'],[2,'Другая']]);
 notes.set(1,'Исправленная');context.clearSavedReportNote(notes,1,'Первая');assert.equal(notes.get(1),'Исправленная');
 context.clearSavedReportNote(notes,1,'Исправленная');assert.equal(notes.has(1),false);assert.equal(notes.get(2),'Другая');
});

test('approval preview describes report counts as informational, not evidence or publication',()=>{
 const message=context.sponsorApprovalPrompt({report_new_count:2,report_reviewing_count:1,report_closed_count:3});
 assert.match(message,/новых обращений 2/);assert.match(message,/на рассмотрении 1/);assert.match(message,/закрытых 3/);
 assert.match(message,/не доказывают нарушение/);assert.match(message,/может измениться до сохранения/);assert.match(message,/не будет опубликован/);
});

test('report capacity includes deleted listings and only editable reports count as history-exhausted',()=>{
 const rows=[{listing_removed:0,revision:100},{listing_removed:1,revision:100},{listing_removed:0,revision:99}];
 const counts=context.reportCapacity(rows);assert.equal(counts.used,3);assert.equal(counts.remaining,197);assert.equal(counts.removed,1);assert.equal(counts.exhausted,1);
});

test('report note revision warning applies only when a draft predates the loaded revision',()=>{
 const revisions=new Map([[7,2]]);
 assert.equal(context.reportDraftStale(revisions,7,2),false);assert.equal(context.reportDraftStale(revisions,7,3),true);assert.equal(context.reportDraftStale(revisions,8,3),false);
});

test('removing one listing clears only its report drafts',()=>{
 const notes=new Map([[1,'первый'],[2,'второй'],[3,'ещё один']]),revisions=new Map([[1,1],[2,2],[3,4]]),listings=new Map([[1,10],[2,20],[3,10]]);
 context.discardListingReportDrafts(notes,revisions,listings,10);
 assert.equal(notes.has(1),false);assert.equal(notes.has(3),false);assert.equal(revisions.has(1),false);assert.equal(listings.has(3),false);
 assert.equal(notes.get(2),'второй');assert.equal(revisions.get(2),2);assert.equal(listings.get(2),20);
});

test('moderation overview counts unique listings without confusing archived and approved',()=>{
 const rows=[{status:'pending',archived:0,report_new_count:2,report_reviewing_count:1},{status:'approved',archived:0,report_new_count:1,report_reviewing_count:0},{status:'approved',archived:1,report_new_count:0,report_reviewing_count:1},{status:'pending',archived:0,report_new_count:0,report_reviewing_count:0},{status:'rejected',archived:1,report_new_count:0,report_reviewing_count:0}];
 const r=context.sponsorQueueOverview(rows);assert.equal(r.pending,2);assert.equal(r.active,2);assert.equal(r.approved,1);assert.equal(r.archived,1);
});

test('queue shortcuts select exactly their matching sets, including active but excluding archived',()=>{
 const rows=[{title:'Pending',author:'A',description:'T',status:'pending',category:'other',archived:0,report_new_count:1},{title:'Approved',author:'A',description:'T',status:'approved',category:'other',archived:0,report_new_count:1},{title:'Archived',author:'A',description:'T',status:'approved',category:'other',archived:1,report_new_count:1},{title:'Quiet',author:'A',description:'T',status:'pending',category:'other',archived:0,report_new_count:0}];
 const titles=key=>{const f=context.sponsorQueueFilter(key);return Array.from(context.filterSponsorListings(rows,'',f.status,'all',f.reports),x=>x.title).join(',')};
 assert.equal(titles('pending'),'Pending,Quiet');assert.equal(titles('active'),'Pending,Approved');assert.equal(titles('approved'),'Approved');assert.equal(titles('archived'),'Archived');assert.equal(context.sponsorQueueFilter('other'),null);
});

test('moderation journal listing number is a positive safe integer or empty',()=>{
 assert.equal(context.parseSponsorFeedListingId(''),null);assert.equal(context.parseSponsorFeedListingId(' 0012 '),12);
 for(const value of ['0','-1','1.5','1e3','1x','1234567890123456'])assert.throws(()=>context.parseSponsorFeedListingId(value));
});

test('appeal filtering and counts distinguish statuses, parties and removed listings',()=>{
 const rows=[{id:1,report_id:10,listing_id:40,status:'new',party:'author',listing_removed:0},{id:2,report_id:11,listing_id:40,status:'reviewing',party:'complainant',listing_removed:0},{id:3,report_id:12,listing_id:41,status:'new',party:'author',listing_removed:1},{id:4,report_id:13,listing_id:42,status:'closed',party:'author',listing_removed:0}];
 const ids=(q='',status='all',party='all',listing='all')=>Array.from(context.filterSponsorAppeals(rows,q,status,party,listing),x=>x.id).join(',');
 assert.equal(ids('40'),'1,2');assert.equal(ids('4'),'4');assert.equal(ids('1','new','author','active'),'1');assert.equal(ids('','new','author','removed'),'3');assert.equal(ids('','reviewing','author'),'');
 const counts=context.sponsorAppealCounts(rows);assert.equal(counts.new,1);assert.equal(counts.reviewing,1);assert.equal(counts.closed,1);assert.equal(counts.removed,1);
});

test('report-specific appeal scope matches report ID, not an identical appeal or listing ID',()=>{
 const rows=[{id:40,report_id:41,listing_id:42,status:'new',party:'author',listing_removed:0},{id:12,report_id:40,listing_id:5,status:'closed',party:'author',listing_removed:0},{id:13,report_id:40,listing_id:40,status:'new',party:'complainant',listing_removed:1}];
 const ids=(scope,q='')=>Array.from(context.filterSponsorAppeals(rows,q,'all','all','all',scope),x=>x.id).join(',');
 assert.equal(ids(40),'12,13');assert.equal(ids(40,'40'),'12,13');assert.equal(ids(null),'40,12,13');
});

test('appeal-to-report scope uses only the exact report ID, even after listing removal',()=>{
 const rows=[{id:4,listing_id:9,listing_title:'A',listing_removed:0,status:'new',category:'other'}, {id:9,listing_id:4,listing_title:'',listing_removed:1,status:'closed',category:'other'}, {id:10,listing_id:9,listing_title:'B',listing_removed:0,status:'reviewing',category:'other'}];
 const selected=context.filterSponsorReports(rows,'','all','all',null,'all',9);assert.equal(selected.length,1);assert.equal(selected[0].id,9);assert.equal(selected[0].listing_removed,1);
});

test('appeal feed drilldown scopes by exact appeal ID, not matching report or listing IDs',()=>{
 const rows=[{id:9,report_id:3,listing_id:4,status:'new',party:'author',listing_removed:1},{id:10,report_id:9,listing_id:5,status:'closed',party:'author',listing_removed:0},{id:11,report_id:4,listing_id:9,status:'new',party:'complainant',listing_removed:0}];
 const result=context.filterSponsorAppeals(rows,'','all','all','all',null,9);assert.equal(result.length,1);assert.equal(result[0].id,9);
});

test('report filters distinguish open, closed-only and no virtual reviews independently of removed listings',()=>{
 const rows=[{id:1,listing_id:10,listing_title:'A',listing_removed:0,status:'new',category:'other',appeal_new_count:1,appeal_closed_count:1},{id:2,listing_id:11,listing_title:'B',listing_removed:0,status:'closed',category:'spam',appeal_reviewing_count:1},{id:3,listing_id:12,listing_title:'',listing_removed:1,status:'new',category:'other',appeal_closed_count:1},{id:4,listing_id:13,listing_title:'C',listing_removed:0,status:'new',category:'other'}];
 const ids=(appeals,status='all',listing='all')=>Array.from(context.filterSponsorReports(rows,'',status,listing,null,'all',null,appeals),x=>x.id).join(',');
 assert.equal(ids('open'),'1,2');assert.equal(ids('open','new'),'1');assert.equal(ids('closed_only'),'3');assert.equal(ids('none'),'4');assert.equal(ids('closed_only','all','removed'),'3');
 assert.equal(context.filterSponsorReports(rows,'','all','all').length,4);
});

test('listing drilldown uses exact listing ID and keeps existing filters independent',()=>{
 const rows=[{id:1,title:'One',author:'A',description:'D',status:'pending',category:'other',archived:0},{id:2,title:'Two',author:'B',description:'D',status:'approved',category:'other',archived:1}];
 const result=context.filterSponsorListings(rows,'','all','all','all',2);assert.equal(result.length,1);assert.equal(result[0].id,2);
 assert.equal(context.filterSponsorListings(rows,'','pending','all','all',2).length,0);assert.equal(context.filterSponsorListings(rows,'','all','all','all',null).length,2);
});

test('outcome filters select only current closed outcomes, including removed and legacy records',()=>{
 const reports=[{id:1,status:'closed',outcome:'confirmed',listing_removed:0},{id:2,status:'closed',outcome:null,listing_removed:1},{id:3,status:'reviewing',outcome:'confirmed',listing_removed:0},{id:4,status:'closed',outcome:'not_confirmed',listing_removed:0}];
 const ids=items=>Array.from(items,x=>x.id).join(',');
 assert.equal(ids(context.filterSponsorReports(reports,'','all','all',null,'all',null,'all','confirmed')),'1');
 assert.equal(ids(context.filterSponsorReports(reports,'','all','all',null,'all',null,'all','unspecified')),'2');
 assert.equal(ids(context.filterSponsorReports(reports,'','reviewing','all',null,'all',null,'all','confirmed')),'');
 const appeals=[{id:1,status:'closed',outcome:'upheld',listing_removed:0},{id:2,status:'closed',outcome:null,listing_removed:1},{id:3,status:'new',outcome:'upheld',listing_removed:0},{id:4,status:'closed',outcome:'changed',listing_removed:0}];
 assert.equal(ids(context.filterSponsorAppeals(appeals,'','all','all','all',null,null,'changed')),'4');
 assert.equal(ids(context.filterSponsorAppeals(appeals,'','all','all','removed',null,null,'unspecified')),'2');
 assert.equal(ids(context.filterSponsorAppeals(appeals,'','all','all','all',null,null,'upheld')),'1');
});

test('outcome summaries count only displayed closed records and do not treat reopened results as current',()=>{
 const rows=[{status:'closed',outcome:'confirmed'},{status:'closed',outcome:'not_confirmed',listing_removed:1},{status:'closed',outcome:null},{status:'closed'},{status:'reviewing',outcome:'confirmed'}];
 const count=context.closedOutcomeCounts(rows,'confirmed','not_confirmed');assert.equal(count.first,1);assert.equal(count.second,1);assert.equal(count.unspecified,2);
 const filtered=rows.filter(row=>!row.listing_removed);const visible=context.closedOutcomeCounts(filtered,'confirmed','not_confirmed');assert.equal(visible.second,0);assert.equal(visible.unspecified,2);
 const appeals=context.closedOutcomeCounts([{status:'closed',outcome:'changed'},{status:'closed',outcome:'upheld'},{status:'new',outcome:'changed'}],'upheld','changed');assert.equal(appeals.first,1);assert.equal(appeals.second,1);
});

test('snapshot label distinguishes a failed refresh and never implies a deadline',()=>{
 const date=new Date('2026-12-11T12:00:00Z');
 assert.match(context.snapshotLoadedLabel(date),/Последняя успешная загрузка/);
 assert.doesNotMatch(context.snapshotLoadedLabel(date),/попытка обновления не удалась/);
 assert.match(context.snapshotLoadedLabel(date,true),/последняя попытка обновления не удалась/);
 assert.match(context.snapshotLoadedLabel(date,true),/не срок рассмотрения/);
 assert.match(context.snapshotLoadedLabel(new Date(NaN)),/время недоступно/);
});

test('deleting one listing discards only its stored review draft values and revision metadata',()=>{
 const notes=new Map([[1,'draft one'],[2,'draft two']]),revisions=new Map([[1,3],[2,4]]),listings=new Map([[1,10],[2,20]]);
 const outcomes=new Map([[1,'upheld'],[2,'changed']]),outcomeRevisions=new Map([[1,3],[2,4]]),outcomeListings=new Map([[1,10],[2,20]]);
 context.discardListingReportDrafts(notes,revisions,listings,10);context.discardListingReportDrafts(outcomes,outcomeRevisions,outcomeListings,10);
 assert.equal(notes.has(1),false);assert.equal(revisions.has(1),false);assert.equal(outcomes.has(1),false);assert.equal(outcomeListings.has(1),false);
 assert.equal(notes.get(2),'draft two');assert.equal(revisions.get(2),4);assert.equal(outcomes.get(2),'changed');assert.equal(outcomeRevisions.get(2),4);
});

test('unsaved moderation drafts include forms, notes and selected outcomes',()=>{
 const clean=()=>({notes:[new Map().values()],outcomes:[new Map()],forms:[false,false]});
 assert.equal(context.hasModerationDraft(clean()),false);
 assert.equal(context.hasModerationDraft({...clean(),notes:[new Map([[1,' note ']]).values()]}),true);
 assert.equal(context.hasModerationDraft({...clean(),notes:[new Map([[1,'   ']]).values()]}),false);
 assert.equal(context.hasModerationDraft({...clean(),outcomes:[new Map([[1,'changed']])]}),true);
 assert.equal(context.hasModerationDraft({...clean(),forms:[false,true]}),true);
});

test('moderation form treats changed category or party as a draft even with empty text',()=>{
 assert.equal(context.moderationFormHasDraft(false,'',0),false);
 assert.equal(context.moderationFormHasDraft(false,'   ',0),false);
 assert.equal(context.moderationFormHasDraft(false,'',1),true);
 assert.equal(context.moderationFormHasDraft(false,' draft ',0),true);
 assert.equal(context.moderationFormHasDraft(true,'draft',1),false);
});

test('opening a report by its exact number includes closed or deleted-listing records',()=>{
 const rows=[{id:21,status:'new',listing_id:2,listing_removed:0},{id:22,status:'closed',listing_id:3,listing_removed:1}];
 const shown=context.filterSponsorReports(rows,'','all','all',null,'all',22,'all','all');
 assert.equal(shown.length,1);assert.equal(shown[0].id,22);
 assert.equal(context.filterSponsorReports(rows,'','all','all',null,'all',23,'all','all').length,0);
});

test('exact listing selection includes archived cards without matching other numbers',()=>{
 const rows=[{id:3,title:'a',author:'a',description:'a',status:'pending',archived:0,category:'other'},{id:31,title:'b',author:'b',description:'b',status:'approved',archived:1,category:'other'}];
 const result=context.filterSponsorListings(rows,'','all','all','all',31);assert.equal(result.length,1);assert.equal(result[0].id,31);
 assert.equal(context.filterSponsorListings(rows,'','all','all','all',99).length,0);
});

test('note revision remains stale across later changes until draft is cleared',()=>{
 const revisions=new Map([[9,2]]);assert.equal(context.reportDraftStale(revisions,9,2),false);assert.equal(context.reportDraftStale(revisions,9,3),true);assert.equal(context.reportDraftStale(revisions,9,4),true);revisions.delete(9);assert.equal(context.reportDraftStale(revisions,9,4),false);
});

test('comparison with latest listing covers all editable fields without altering source',()=>{
 const original={title:'A',author:'B',category:'other',description:'D',contact:'E'};
 const draft={...original,title:'New',category:'events',contact:'F'};
 const changes=context.sponsorFieldChanges(original,draft);assert.equal(Array.from(changes,x=>x.key).join(','),'title,category,contact');assert.equal(original.title,'A');assert.equal(draft.title,'New');
});
