// Readiness is informational only; it is not a purchase or participant access.
function adminCoverageFlags(product,levelPrice){
 if(!product)return {unassigned:true,noDraft:false,unpublished:false,outdated:false,price:false,attention:true};
 const flags={unassigned:false,noDraft:!product.has_draft,unpublished:!product.publication_revision||!!product.publication_withdrawn,outdated:!!product.publication_revision&&!product.publication_withdrawn&&!!product.publication_outdated,price:product.price===null||product.price!==levelPrice};
 flags.attention=flags.noDraft||flags.unpublished||flags.outdated||flags.price;return flags;
}
function adminCoverageRollup(summary){
 const products=new Map(summary.products.map(product=>[product.id,product]));
 const assignments=new Map(summary.assignments.map(a=>[`${a.network_id}:${a.level}`,a.product_id]));
 return summary.networks.map(network=>{
  const counts={unassigned:0,noDraft:0,unpublished:0,outdated:0,price:0,attention:0};
  for(let level=1;level<=12;level++){
   const product=products.get(assignments.get(`${network.id}:${level}`));
   const flags=adminCoverageFlags(product,summary.level_prices[network.matrix_type][level-1]);
   for(const key of Object.keys(counts))if(flags[key])counts[key]++;
  }
  return {network,counts};
 });
}
function filterSponsorListings(rows,query,status,category,reports='all',listingId=null){
 const term=query.trim().toLocaleLowerCase('ru');
 return rows.filter(item=>{
  const open=(item.report_new_count||0)+(item.report_reviewing_count||0),closed=item.report_closed_count||0;
  return (listingId===null||item.id===listingId)&&(status==='all'||(status==='archived'?!!item.archived:status==='active'?!item.archived:!item.archived&&item.status===status))&&(category==='all'||item.category===category)&&(reports==='all'||(reports==='open'&&open>0)||(reports==='closed_only'&&open===0&&closed>0)||(reports==='none'&&open===0&&closed===0))&&(!term||[item.title,item.author,item.description].some(text=>text.toLocaleLowerCase('ru').includes(term)));
 });
}
function filterSponsorReports(rows,query,status,listing,listingId=null,category='all',reportId=null,appeals='all',outcome='all'){
 const term=query.trim().toLocaleLowerCase('ru');
 return rows.filter(item=>{const open=(item.appeal_new_count||0)+(item.appeal_reviewing_count||0),closed=item.appeal_closed_count||0;
  return matchesCurrentOutcome(item,outcome)&&(appeals==='all'||(appeals==='open'&&open>0)||(appeals==='closed_only'&&open===0&&closed>0)||(appeals==='none'&&open===0&&closed===0))&&(reportId===null||item.id===reportId)&&(listingId===null||item.listing_id===listingId)&&(category==='all'||item.category===category)&&(status==='all'||item.status===status)&&(listing==='all'||(listing==='removed'?!!item.listing_removed:!item.listing_removed))&&(!term||String(item.id)===term||String(item.listing_id)===term||(!item.listing_removed&&item.listing_title.toLocaleLowerCase('ru').includes(term)));
 });
}
function sortSponsorReports(rows,order){
 const field=order==='updated'?'updated_at':'created_at',ascending=order==='oldest';
 return [...rows].sort((a,b)=>{
  const left=Date.parse(a[field]),right=Date.parse(b[field]);
  if(Number.isNaN(left)||Number.isNaN(right)){if(Number.isNaN(left)!==Number.isNaN(right))return Number.isNaN(left)?1:-1;return b.id-a.id}
  return (ascending?left-right:right-left)||(ascending?a.id-b.id:b.id-a.id);
 });
}
function clearSavedReportNote(notes,id,submitted){if((notes.get(id)||'')===submitted)notes.delete(id)}
function reportDraftStale(revisions,id,current){return revisions.has(id)&&revisions.get(id)!==current}
function sponsorApprovalPrompt(item){
 return `Одобрить виртуальный пример для будущей витрины? Участникам он не будет опубликован.\n\nНа момент последней загрузки: новых обращений ${item.report_new_count}, на рассмотрении ${item.report_reviewing_count}, закрытых ${item.report_closed_count}. Обращения не доказывают нарушение; их количество может измениться до сохранения. Решение принимает администратор.`;
}
function reportCapacity(rows){
 const used=rows.length,removed=rows.filter(item=>item.listing_removed).length,exhausted=rows.filter(item=>!item.listing_removed&&item.revision>=100).length;
 return {used,remaining:Math.max(0,200-used),removed,exhausted};
}
function discardListingReportDrafts(notes,revisions,listings,listingId){
 for(const [id,owner] of listings)if(owner===listingId){notes.delete(id);revisions.delete(id);listings.delete(id)}
}
function sponsorQueueOverview(rows){
 const hasOpen=item=>(item.report_new_count||0)+(item.report_reviewing_count||0)>0;
 return {pending:rows.filter(item=>!item.archived&&item.status==='pending').length,active:rows.filter(item=>!item.archived&&hasOpen(item)).length,approved:rows.filter(item=>!item.archived&&item.status==='approved'&&hasOpen(item)).length,archived:rows.filter(item=>item.archived&&hasOpen(item)).length};
}
function sponsorQueueFilter(key){
 return ({pending:{status:'pending',reports:'all'},active:{status:'active',reports:'open'},approved:{status:'approved',reports:'open'},archived:{status:'archived',reports:'open'}})[key]||null;
}
function parseSponsorFeedListingId(value){
 const text=value.trim();if(!text)return null;if(!/^\d{1,15}$/.test(text))throw new Error('Invalid listing ID');const id=Number(text);if(!Number.isSafeInteger(id)||id<1)throw new Error('Invalid listing ID');return id;
}
function snapshotLoadedLabel(date,failed=false){
 const time=Number.isNaN(date.getTime())?'время недоступно':date.toLocaleString('ru-RU');
 return `Последняя успешная загрузка: ${time} (часы устройства). Данные могли измениться после загрузки${failed?'; последняя попытка обновления не удалась':''}. Это не срок рассмотрения.`;
}
function moderationFormHasDraft(hidden,description,selectedIndex){return !hidden&&(!!description.trim()||selectedIndex>0)}
function hasModerationDraft({notes=[],outcomes=[],forms=[]}){
 return notes.some(values=>[...values].some(value=>value.trim()))||outcomes.some(values=>values.size>0)||forms.some(Boolean);
}
function closedOutcomeCounts(rows,first,second){
 const counts={first:0,second:0,unspecified:0};
 for(const item of rows){if(item.status!=='closed')continue;if(item.outcome===first)counts.first++;else if(item.outcome===second)counts.second++;else if(item.outcome==null)counts.unspecified++}
 return counts;
}
function matchesCurrentOutcome(item,outcome){return outcome==='all'||(item.status==='closed'&&(outcome==='unspecified'?item.outcome==null:item.outcome===outcome))}
function filterSponsorAppeals(rows,query,status,party,listing,reportId=null,appealId=null,outcome='all'){
 const term=query.trim();return rows.filter(item=>matchesCurrentOutcome(item,outcome)&&(appealId===null||item.id===appealId)&&(reportId===null||item.report_id===reportId)&&(status==='all'||item.status===status)&&(party==='all'||item.party===party)&&(listing==='all'||(listing==='removed'?!!item.listing_removed:!item.listing_removed))&&(!term||[item.id,item.report_id,item.listing_id].some(id=>String(id)===term)));
}
function sponsorAppealCounts(rows){
 const active=rows.filter(item=>!item.listing_removed);return {new:active.filter(item=>item.status==='new').length,reviewing:active.filter(item=>item.status==='reviewing').length,closed:active.filter(item=>item.status==='closed').length,removed:rows.length-active.length};
}
function sponsorFieldChanges(original,current){
 return ['title','author','category','description','contact'].filter(key=>original[key]!==current[key]).map(key=>({key,before:original[key],after:current[key]}));
}
function sponsorVersionFields(version){
 return Object.fromEntries(['title','author','category','description','contact'].map(key=>[key,version[key]]));
}
(() => {
 const form=document.querySelector('#admin-login'),login=document.querySelector('#admin-login-area'),content=document.querySelector('#admin-content'),message=document.querySelector('#admin-message');
 const networkList=document.querySelector('#admin-networks'),productList=document.querySelector('#admin-products'),assignmentList=document.querySelector('#admin-assignments');
 const productForm=document.querySelector('#admin-product-form'),assignmentForm=document.querySelector('#admin-assignment-form'),networkForm=document.querySelector('#admin-network-form'),inviteForm=document.querySelector('#admin-invite-form'),networkSelect=document.querySelector('#admin-network-select'),participantList=document.querySelector('#admin-participants');
 let csrf=null,ready=false,summary=null,pendingProduct=null,pendingAssignment=null,pendingNetwork=null,pendingInvite=null,editingProductId=null,participantLoad=0,authGeneration=0;
 const pendingActions=new Map();
 let invitePreviewVersion=0,invitePreviewDoc=null;const invitePreview=document.querySelector('#admin-invite-preview'),inviteConfirm=document.querySelector('#admin-invite-confirm');
 const productSearch=document.querySelector('#admin-product-search'),productMaterialFilter=document.querySelector('#admin-product-material-filter'),productAssignmentFilter=document.querySelector('#admin-product-assignment-filter'),productCount=document.querySelector('#admin-product-count'),productPublicationFilter=document.querySelector('#admin-product-publication-filter');
 const coverageNetwork=document.querySelector('#admin-coverage-network'),coverageList=document.querySelector('#admin-coverage-list'),coverageCount=document.querySelector('#admin-coverage-count'),coverageFilter=document.querySelector('#admin-coverage-filter'),coverageShown=document.querySelector('#admin-coverage-shown'),coverageAll=document.querySelector('#admin-coverage-all');
 const draftEditor=document.querySelector('#admin-draft-editor'),draftForm=document.querySelector('#admin-draft-form'),draftBody=draftForm.elements.namedItem('body');
 const draftPreview=document.querySelector('#admin-draft-preview'),draftPreviewTitle=document.querySelector('#admin-draft-preview-title'),draftPreviewBody=document.querySelector('#admin-draft-preview-body'),draftPreviewToggle=document.querySelector('#admin-draft-preview-toggle'),draftCount=document.querySelector('#admin-draft-count'),draftState=document.querySelector('#admin-draft-state');
 let draftProductId=null,draftRevision=0,draftOriginal='',draftVersion=0,pendingDraft=null,publicationState=null,pendingPublish=null,publishingVersion=null;
 let editionsVersion=0,editionReadVersion=0,editionsCursor=null,selectedEdition=null,pendingRestore=null,restoringVersion=null;const editionsLoad=document.querySelector('#admin-editions-load'),editionsList=document.querySelector('#admin-editions-list'),editionsMore=document.querySelector('#admin-editions-more'),editionPreview=document.querySelector('#admin-edition-preview'),editionRestore=document.querySelector('#admin-edition-restore');
 let withdrawingVersion=null,pendingWithdraw=null;
 const withdrawButton=document.querySelector('#admin-withdraw'),publicationButton=document.querySelector('#admin-publish'),publicationDetails=document.querySelector('#admin-publication-details'),publicationStatus=document.querySelector('#admin-publication-status');
 const sponsorForm=document.querySelector('#admin-sponsor-form'),sponsorLoad=document.querySelector('#admin-sponsor-load'),sponsorList=document.querySelector('#admin-sponsor-list'),sponsorMessage=document.querySelector('#admin-sponsor-message');
 const sponsorOverview=document.querySelector('#admin-sponsor-overview'),sponsorOverviewState=document.querySelector('#admin-sponsor-overview-state');
 let sponsorOverviewStale=false;
 const sponsorTools=document.querySelector('#admin-sponsor-tools'),sponsorSearch=document.querySelector('#admin-sponsor-search'),sponsorStatusFilter=document.querySelector('#admin-sponsor-status-filter'),sponsorCategoryFilter=document.querySelector('#admin-sponsor-category-filter'),sponsorReportFilter=document.querySelector('#admin-sponsor-report-filter'),sponsorScope=document.querySelector('#admin-sponsor-scope'),sponsorScopeClear=document.querySelector('#admin-sponsor-scope-clear'),sponsorCount=document.querySelector('#admin-sponsor-count');
 const sponsorDiff=document.querySelector('#admin-sponsor-diff'),sponsorDiffList=document.querySelector('#admin-sponsor-diff-list');
 const sponsorLatest=document.querySelector('#admin-sponsor-latest'),sponsorLatestButton=document.querySelector('#admin-sponsor-compare-latest'),sponsorLatestState=document.querySelector('#admin-sponsor-latest-state'),sponsorLatestDiff=document.querySelector('#admin-sponsor-latest-diff'),sponsorLatestAdopt=document.querySelector('#admin-sponsor-adopt-latest');let sponsorLatestVersion=0,sponsorLatestSnapshot=null;
 const sponsorShowcase=document.querySelector('#admin-sponsor-showcase'),showcaseSearch=document.querySelector('#admin-showcase-search'),showcaseCategory=document.querySelector('#admin-showcase-category'),showcaseCount=document.querySelector('#admin-showcase-count'),showcaseList=document.querySelector('#admin-showcase-list');
 let sponsorVersion=0,sponsorPending=null,sponsorRows=[],sponsorEditing=null,sponsorOriginal='',sponsorSaving=false,sponsorApprovalChecking=false,sponsorRemoving=false,sponsorListingScope=null;
 let sponsorLinkItem=null,sponsorLinkVersion=0,sponsorLinkPeople=[],sponsorLinkSaving=false;
 let sponsorLevelPreviewVersion=0;
 const sponsorLevelPreview=document.querySelector('#admin-sponsor-level-preview'),sponsorLevelTitle=document.querySelector('#admin-sponsor-level-title'),sponsorLevelResult=document.querySelector('#admin-sponsor-level-result');
 const sponsorLink=document.querySelector('#admin-sponsor-link'),sponsorLinkNetwork=document.querySelector('#admin-sponsor-link-network'),sponsorLinkPerson=document.querySelector('#admin-sponsor-link-person'),sponsorLinkSave=document.querySelector('#admin-sponsor-link-save'),sponsorLinkRemove=document.querySelector('#admin-sponsor-link-remove'),sponsorLinkMessage=document.querySelector('#admin-sponsor-link-message');
 const appealForm=document.querySelector('#admin-appeal-form'),appealSelected=document.querySelector('#admin-appeal-selected'),appealLoad=document.querySelector('#admin-appeals-load'),appealMessage=document.querySelector('#admin-appeals-message'),appealList=document.querySelector('#admin-appeals-list');
 const appealTools=document.querySelector('#admin-appeals-tools'),appealSearch=document.querySelector('#admin-appeals-search'),appealStatusFilter=document.querySelector('#admin-appeals-status'),appealOutcomeFilter=document.querySelector('#admin-appeals-outcome'),appealPartyFilter=document.querySelector('#admin-appeals-party'),appealListingFilter=document.querySelector('#admin-appeals-listing'),appealSort=document.querySelector('#admin-appeals-sort'),appealCount=document.querySelector('#admin-appeals-count'),appealOutcomeCount=document.querySelector('#admin-appeals-outcome-count'),appealLoadedAt=document.querySelector('#admin-appeals-loaded-at'),appealScope=document.querySelector('#admin-appeals-scope'),appealScopeClear=document.querySelector('#admin-appeals-scope-clear');
 let appealReport=null,appealRows=[],appealVersion=0,appealEpoch=0,appealBusy=false,appealReportScope=null,appealSpecificId=null;const appealNotes=new Map(),appealNoteRevisions=new Map(),appealNoteListings=new Map(),appealOutcomes=new Map(),appealOutcomeRevisions=new Map(),appealOutcomeListings=new Map();
 let appealFeedVersion=0,appealFeedCursor=null,appealFeedApplied=null,appealFeedIds=new Set();
 const appealFeed=document.querySelector('#admin-appeal-feed'),appealFeedLoad=document.querySelector('#admin-appeal-feed-load'),appealFeedMore=document.querySelector('#admin-appeal-feed-more'),appealFeedList=document.querySelector('#admin-appeal-feed-list'),appealFeedMessage=document.querySelector('#admin-appeal-feed-message'),appealFeedListing=document.querySelector('#admin-appeal-feed-listing'),appealFeedReport=document.querySelector('#admin-appeal-feed-report'),appealFeedAppeal=document.querySelector('#admin-appeal-feed-appeal'),appealFeedStatus=document.querySelector('#admin-appeal-feed-status');
 const reportForm=document.querySelector('#admin-report-form'),reportSelected=document.querySelector('#admin-report-selected'),reportList=document.querySelector('#admin-reports-list'),reportMessage=document.querySelector('#admin-reports-message'),reportSnapshot=document.querySelector('#admin-reports-snapshot'),reportLoad=document.querySelector('#admin-reports-load');
 let reportLoadedTime=null,appealLoadedTime=null;
 let reportListing=null,reportRows=[],reportVersion=0,reportBusy=false,reportListingId=null,reportSpecificId=null,reportAppealCountsStale=false,reportEpoch=0,reportPreviewVersion=0,reportPreviewItem=null;
 const reportTools=document.querySelector('#admin-reports-tools'),reportSearch=document.querySelector('#admin-reports-search'),reportStatusFilter=document.querySelector('#admin-reports-status'),reportOutcomeFilter=document.querySelector('#admin-reports-outcome'),reportListingFilter=document.querySelector('#admin-reports-listing'),reportCategoryFilter=document.querySelector('#admin-reports-category'),reportAppealFilter=document.querySelector('#admin-reports-appeal-filter'),reportSort=document.querySelector('#admin-reports-sort'),reportCount=document.querySelector('#admin-reports-count'),reportOutcomeCount=document.querySelector('#admin-reports-outcome-count'),reportLoadedAt=document.querySelector('#admin-reports-loaded-at'),reportListingScope=document.querySelector('#admin-reports-scope'),reportListingClear=document.querySelector('#admin-reports-scope-clear'),reportNotes=new Map(),reportNoteRevisions=new Map(),reportNoteListings=new Map(),reportOutcomes=new Map(),reportOutcomeRevisions=new Map(),reportOutcomeListings=new Map();
 let reportFeedVersion=0,reportFeedCursor=null,reportFeedHistoryVersion=0,reportFeedIds=new Set(),reportFeedListingIds=new Set(),reportFeedApplied=null;
 const reportFeed=document.querySelector('#admin-report-feed'),reportFeedLoad=document.querySelector('#admin-report-feed-load'),reportFeedMore=document.querySelector('#admin-report-feed-more'),reportFeedList=document.querySelector('#admin-report-feed-list'),reportFeedMessage=document.querySelector('#admin-report-feed-message'),reportFeedHistory=document.querySelector('#admin-report-feed-history'),reportFeedHistoryTitle=document.querySelector('#admin-report-feed-history-title'),reportFeedHistoryList=document.querySelector('#admin-report-feed-history-list'),reportFeedListing=document.querySelector('#admin-report-feed-listing'),reportFeedReport=document.querySelector('#admin-report-feed-report'),reportFeedStatus=document.querySelector('#admin-report-feed-status');
 const reportRecheck=document.querySelector('#admin-report-recheck'),reportPreview=document.querySelector('#admin-report-preview'),reportPreviewContent=document.querySelector('#admin-report-preview-content'),reportAdopt=document.querySelector('#admin-report-adopt');
 const appealOutcomeLabels={upheld:'Прежнее решение сохранено',changed:'Решение изменено'};
 const reportOutcomeLabels={confirmed:'Нарушение подтверждено',not_confirmed:'Нарушение не подтвердилось'};
 const reportStatuses={new:'Новое',reviewing:'На рассмотрении',closed:'Закрыто'},reportCategories={misleading:'Вводит в заблуждение',spam:'Спам',unsafe:'Небезопасное содержание',other:'Другое'};
 const sponsorNotes=new Map(),sponsorNoteRevisions=new Map();
 let sponsorFeedVersion=0,sponsorFeedCursor=null,sponsorFeedListings=new Set(),sponsorFeedApplied=null;
 const sponsorFeed=document.querySelector('#admin-sponsor-feed'),sponsorFeedLoad=document.querySelector('#admin-sponsor-feed-load'),sponsorFeedMore=document.querySelector('#admin-sponsor-feed-more'),sponsorFeedList=document.querySelector('#admin-sponsor-feed-list'),sponsorFeedMessage=document.querySelector('#admin-sponsor-feed-message'),sponsorFeedListing=document.querySelector('#admin-sponsor-feed-listing'),sponsorFeedAction=document.querySelector('#admin-sponsor-feed-action');
 let sponsorHistoryVersion=0,sponsorHistoryId=null,sponsorHistoryCursor=null;
 let sponsorRemovalsVersion=0,sponsorRemovalsCursor=null,sponsorRemovalIds=new Set();
 const sponsorRemovalsList=document.querySelector('#admin-sponsor-removals-list'),sponsorRemovalsMore=document.querySelector('#admin-sponsor-removals-more'),sponsorRemovalsLoad=document.querySelector('#admin-sponsor-removals-load'),sponsorRemovalsMessage=document.querySelector('#admin-sponsor-removals-message');
 const sponsorHistory=document.querySelector('#admin-sponsor-history'),sponsorHistoryTitle=document.querySelector('#admin-sponsor-history-title'),sponsorHistoryList=document.querySelector('#admin-sponsor-history-list'),sponsorHistoryMore=document.querySelector('#admin-sponsor-history-more');
 let sponsorVersionsId=null,sponsorVersionsCursor=null,sponsorVersionsVersion=0,sponsorVersionRead=0,selectedSponsorVersion=null;
 const sponsorVersionCopy=document.querySelector('#admin-sponsor-version-copy');
 const sponsorVersions=document.querySelector('#admin-sponsor-versions'),sponsorVersionsTitle=document.querySelector('#admin-sponsor-versions-title'),sponsorVersionsList=document.querySelector('#admin-sponsor-versions-list'),sponsorVersionsMore=document.querySelector('#admin-sponsor-versions-more'),sponsorVersionDetail=document.querySelector('#admin-sponsor-version-detail');
 const sponsorCategories={coaching:'Коучинг',education:'Обучение',wellbeing:'Благополучие',events:'Мероприятия',other:'Другое'};
 const sponsorStatuses={pending:'На проверке',approved:'Одобрено для будущей витрины',rejected:'Отклонено'};
 let importVersion=0,importDoc=null,importCanCommit=false,pendingImport=null;
 const importFile=document.querySelector('#admin-import-file'),importPreview=document.querySelector('#admin-import-preview'),importConfirm=document.querySelector('#admin-import-confirm'),importResult=document.querySelector('#admin-import-result');
 let auditCursor=null,auditVersion=0;
 const ownerNetwork=document.querySelector('#admin-owner-network'),ownerDistance=document.querySelector('#admin-owner-distance'),ownerForm=document.querySelector('#admin-owner-form'),ownerStatus=document.querySelector('#admin-owner-status');
 let ownerPlans=[],ownerLive=[],ownerConnected=false,ownerVersion=0,ownerNetworkValue='',ownerDistanceValue='',ownerOriginal='',ownerPending=null,ownerConnectPending=null;
 const ownerConnect=document.querySelector('#admin-owner-connect'),ownerConnectStatus=document.querySelector('#admin-owner-connect-status');
 for(let i=1;i<=12;i++){const option=document.createElement('option');option.value=String(i);option.textContent=`${i} выше корня`;ownerDistance.append(option)}
 let ownerAuditVersion=0,ownerAuditCursor=null;const ownerAuditLoad=document.querySelector('#admin-owner-audit-load'),ownerAuditList=document.querySelector('#admin-owner-audit-list'),ownerAuditMore=document.querySelector('#admin-owner-audit-more');
 let replayHistoryVersion=0;const replayHistoryLoad=document.querySelector('#admin-replay-history-load'),replayHistoryList=document.querySelector('#admin-replay-history-list');
 let replayVersion=0,replaySnapshot=null,replayPending=null,replayImported=false;const replayApply=document.querySelector('#admin-replay-apply');const replayLoad=document.querySelector('#admin-replay-load'),replayResult=document.querySelector('#admin-replay-result'),replayCheck=document.querySelector('#admin-replay-check'),replayCheckStatus=document.querySelector('#admin-replay-check-status');
 let outsideCursor=null,outsideVersion=0;
 const outsideLoad=document.querySelector('#admin-outside-load'),outsideList=document.querySelector('#admin-outside-list'),outsideMore=document.querySelector('#admin-outside-more');
 const auditList=document.querySelector('#admin-audit-list'),auditMore=document.querySelector('#admin-audit-more');
 const detail=document.querySelector('#admin-participant-detail'),detailLevel=document.querySelector('#admin-detail-level');
 let ownerPathVersion=0;const ownerPathLoad=document.querySelector('#admin-owner-path-load'),ownerPathList=document.querySelector('#admin-owner-path-list');
 let levelSummaryVersion=0;const levelSummaryLoad=document.querySelector('#admin-level-summary-load'),levelSummaryList=document.querySelector('#admin-level-summary-list');
 let activationProductsVersion=0,activationEditionVersion=0;const activationProductsLoad=document.querySelector('#admin-activation-products-load'),activationProductsList=document.querySelector('#admin-activation-products-list'),activationEdition=document.querySelector('#admin-activation-edition');
 let detailPerson=null,detailVersion=0,slotsVersion=0,slotsOffset=0,slotsTotal=0,shownSlots=[],historyVersion=0,historyCursor=null;
 let detailNameRevision=null;const participantRename=document.querySelector('#admin-participant-rename');
 let adminParticipants=[],adminCollapsed=new Set(),adminQuery='',adminTreeNetwork=null;
 const adminSearch=document.querySelector('#admin-participant-search'),inviterSearch=document.querySelector('#admin-inviter-search');
 const historyFilter=document.querySelector('#admin-history-filter'),historyMore=document.querySelector('#admin-history-more');
 for(let i=1;i<=12;i++){const o=document.createElement('option');o.value=String(i);o.textContent='Сундук '+String(i).padStart(2,'0');detailLevel.append(o)}
 async function request(path,options={}){
  const response=await fetch(path,{credentials:'same-origin',cache:'no-store',...options,headers:{'X-Admin-Client':'1',...options.headers}});
  if(response.headers.get('X-Admin-Service')!=='matrix-staging-v1'){const error=new Error('server unavailable');error.status=0;throw error}
  if(!response.ok){const error=new Error('request failed');error.status=response.status;throw error}
  return (await response.json()).data;
 }
 const money=n=>new Intl.NumberFormat('ru-RU').format(n)+' ₽';
 function addRow(container,title,detail){
  const row=document.createElement('div'),heading=document.createElement('strong'),description=document.createElement('span');
  row.className='admin-row';heading.textContent=title;description.textContent=detail;row.append(heading,description);container.append(row);
 }
 function setOptions(select,rows,placeholder){
  const old=select.value;select.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent=placeholder;select.append(empty);
  for(const item of rows){const o=document.createElement('option');o.value=String(item.id);o.textContent=item.title;select.append(o)}
  if(rows.some(x=>String(x.id)===old))select.value=old;
 }
 async function showSummary(){
  const generation=authGeneration,data=await request('/admin-api/summary');
  if(generation!==authGeneration||!csrf)return;summary=data;networkList.replaceChildren();productList.replaceChildren();assignmentList.replaceChildren();
  const openProduct=summary.products.find(p=>p.id===draftProductId);
  if(openProduct&&publicationState){publicationState.current={title:openProduct.title,description:openProduct.description,price:openProduct.price};publicationState.withdrawn=!!openProduct.publication_withdrawn;document.querySelector('#admin-draft-title').textContent=openProduct.title;refreshDraftPreview()}
  if(!summary.networks.length)addRow(networkList,'Матриц пока нет','Они появятся после создания на сервере.');
  for(const n of summary.networks)addRow(networkList,n.title,`${n.matrix_type==='start'?'Старт':'Масштаб'} · ${n.root_name} · ${money(n.balance)} · уровень ${n.active_level}${n.reconstructed?' · восстановлено из копии':''}`);
  renderProducts();
  if(!summary.assignments.length)addRow(assignmentList,'Назначений пока нет','Выберите матрицу, сундук и продукт.');
  for(const a of summary.assignments){
   const n=summary.networks.find(x=>x.id===a.network_id),row=document.createElement('div'),info=document.createElement('div'),heading=document.createElement('strong'),detail=document.createElement('span'),button=document.createElement('button');
   row.className='admin-row admin-row-actions';heading.textContent=`${n?n.title:'Матрица'} · сундук ${a.level}`;detail.textContent=a.title;info.append(heading,detail);
   button.type='button';button.className='admin-inline-action';button.dataset.unassignNetwork=String(a.network_id);button.dataset.unassignLevel=String(a.level);button.textContent='Снять';row.append(info,button);assignmentList.append(row);
  }
  setOptions(coverageNetwork,summary.networks,'Выберите матрицу');renderCoverageRollup();renderCoverage();
  setOptions(ownerNetwork,summary.networks,'Выберите матрицу');
  setOptions(assignmentForm.elements.namedItem('network'),summary.networks,'Выберите матрицу');
  setOptions(assignmentForm.elements.namedItem('product'),summary.products,'Выберите продукт');
  setOptions(networkSelect,summary.networks,'Выберите матрицу');
  await loadParticipants();
  if(generation!==authGeneration||!csrf)return;login.hidden=true;content.hidden=false;
 }
 document.querySelector('#admin-catalog-report').addEventListener('click',()=>{
  if(!csrf||!summary)return;
  // Build an explicit allowlist: never export participant records or draft bodies.
  const report={format:'giftos-catalog-report',version:1,created_at:new Date().toISOString(),
   notice:'Справочный отчёт текущих назначений. Не является резервной копией или подтверждением покупки и доступа.',
   networks:summary.networks.map(n=>({id:n.id,title:n.title,matrix_type:n.matrix_type})),
   products:summary.products.map(p=>({id:p.id,title:p.title,description:p.description,price:p.price,has_draft:!!p.has_draft,publication_revision:p.publication_revision,publication_withdrawn:!!p.publication_withdrawn,publication_outdated:!!p.publication_outdated})),
   assignments:summary.assignments.map(a=>({network_id:a.network_id,level:a.level,product_id:a.product_id})),
   virtual_level_prices:summary.level_prices};
  const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='giftos-catalog-report.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  message.textContent='Отчёт сформирован. Он не содержит тексты материалов и не предназначен для восстановления.';
 });
 function renderProducts(){
  productList.replaceChildren();productCount.textContent='';if(!summary)return;
  const query=productSearch.value.trim().toLocaleLowerCase('ru'),material=productMaterialFilter.value,assignment=productAssignmentFilter.value,publication=productPublicationFilter.value;
  const assigned=new Set(summary.assignments.map(a=>a.product_id));
  const products=summary.products.filter(p=>{
   const matches=!query||p.title.toLocaleLowerCase('ru').includes(query)||p.description.toLocaleLowerCase('ru').includes(query);
   return matches&&(material==='all'||(material==='draft' ? !!p.has_draft : !p.has_draft))&&(assignment==='all'||(assignment==='assigned' ? assigned.has(p.id) : !assigned.has(p.id)))&&(publication==='all'||(publication==='published' ? !!p.publication_revision&&!p.publication_withdrawn : publication==='unpublished' ? !p.publication_revision : publication==='withdrawn' ? !!p.publication_withdrawn : !!p.publication_outdated));
  });
  productCount.textContent=`Показано ${products.length} из ${summary.products.length}`;
  if(!summary.products.length)addRow(productList,'Продуктов пока нет','Добавьте первый продукт ниже.');
  else if(!products.length)addRow(productList,'Продукты не найдены','Попробуйте изменить поиск или фильтры.');
  for(const p of products){
   const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),detail=document.createElement('span'),actions=document.createElement('div');
   row.className='admin-row admin-row-actions';title.textContent=p.title;detail.textContent=`${p.price===null?'Цена не указана':money(p.price)} · ${assigned.has(p.id)?'Назначен':'Не назначен'} · ${p.has_draft?'Черновик есть':'Нет черновика'} · ${!p.publication_revision?'Не опубликован':p.publication_withdrawn?'Снят с публикации':p.publication_outdated?'Есть неопубликованные изменения':'Опубликован'}`;info.append(title,detail);actions.className='admin-action-buttons';
   const materialButton=document.createElement('button');materialButton.type='button';materialButton.dataset.draft=String(p.id);materialButton.textContent=p.has_draft?'Материал ✓':'Материал';actions.append(materialButton);
   const edit=document.createElement('button');edit.type='button';edit.dataset.edit=String(p.id);edit.textContent='Изменить';actions.append(edit);
   const remove=document.createElement('button');remove.type='button';remove.dataset.delete=String(p.id);remove.textContent='Удалить';
   if(assigned.has(p.id)){remove.disabled=true;remove.title='Сначала снимите все назначения продукта'}actions.append(remove);row.append(info,actions);productList.append(row);
  }
 }
 productSearch.addEventListener('input',renderProducts);productMaterialFilter.addEventListener('change',renderProducts);productAssignmentFilter.addEventListener('change',renderProducts);productPublicationFilter.addEventListener('change',renderProducts);
 function renderCoverageRollup(){
  coverageAll.replaceChildren();
  const rows=adminCoverageRollup(summary);
  if(!rows.length){addRow(coverageAll,'Серверных матриц пока нет','Создайте матрицу, чтобы проверить назначения.');return}
  for(const {network,counts} of rows){
   const row=document.createElement('div'),info=document.createElement('div'),heading=document.createElement('strong'),detail=document.createElement('span'),button=document.createElement('button');
   row.className='admin-row admin-row-actions';heading.textContent=`${network.title} · ${network.matrix_type==='start'?'Старт':'Масштаб'}`;
   detail.textContent=`Требуют внимания: ${counts.attention} из 12 · без назначения: ${counts.unassigned} · без черновика: ${counts.noDraft} · не опубликованы или сняты: ${counts.unpublished} · новые изменения: ${counts.outdated} · цена: ${counts.price}`;
   info.append(heading,detail);button.type='button';button.className='admin-inline-action';button.dataset.coverageNetwork=String(network.id);button.textContent='Посмотреть';row.append(info,button);coverageAll.append(row);
  }
 }
 coverageAll.addEventListener('click',e=>{
  const button=e.target.closest('[data-coverage-network]');if(!button||!summary?.networks.some(n=>String(n.id)===button.dataset.coverageNetwork))return;
  coverageNetwork.value=button.dataset.coverageNetwork;coverageFilter.value='attention';renderCoverage();
  coverageNetwork.scrollIntoView({behavior:'smooth',block:'center'});coverageNetwork.focus({preventScroll:true});
 });
 function renderCoverage(){
  coverageList.replaceChildren();coverageCount.textContent='';coverageShown.textContent='';
  const network=summary?.networks.find(n=>String(n.id)===coverageNetwork.value);if(!network)return;
  let assigned=0,withDraft=0,published=0,attention=0,shown=0;
  for(let level=1;level<=12;level++){
   const assignment=summary.assignments.find(a=>a.network_id===network.id&&a.level===level);
   const product=assignment&&summary.products.find(p=>p.id===assignment.product_id),price=summary.level_prices[network.matrix_type][level-1];
   const flags=adminCoverageFlags(product,price);
   if(product){assigned++;if(product.has_draft)withDraft++;if(product.publication_revision&&!product.publication_withdrawn)published++}
   if(flags.attention)attention++;
   if(coverageFilter.value!=='all'&&!flags[coverageFilter.value])continue;
   shown++;
   const row=document.createElement('div'),info=document.createElement('div'),heading=document.createElement('strong'),detail=document.createElement('span'),actions=document.createElement('div'),button=document.createElement('button');
   row.className='admin-row admin-row-actions';heading.textContent=`Сундук ${String(level).padStart(2,'0')} · ${money(price)}`;
   if(product){const priceNote=product.price===null?'цена продукта не указана':product.price!==price?'текущая цена продукта '+money(product.price):'текущая цена совпадает';detail.textContent=`${product.title} · ${product.has_draft?'черновик есть':'нет черновика'} · ${!product.publication_revision?'не опубликован':product.publication_withdrawn?'снят с публикации':product.publication_outdated?'опубликован, есть новые изменения':'опубликован'} · ${priceNote}`}
   else detail.textContent='Продукт не назначен';
   info.append(heading,detail);actions.className='admin-action-buttons';button.type='button';button.dataset.coverageLevel=String(level);button.textContent=product?'Изменить назначение':'Назначить';actions.append(button);
   if(product){const material=document.createElement('button');material.type='button';material.dataset.coverageProduct=String(product.id);material.textContent='Открыть материал';actions.append(material)}
   row.append(info,actions);coverageList.append(row);
  }
  coverageCount.textContent=`Назначено: ${assigned} из 12 · с черновиком: ${withDraft} · опубликовано: ${published} · требуют внимания: ${attention}`;
  coverageShown.textContent=`Показано: ${shown} из 12`;
  if(!shown)addRow(coverageList,'Ничего не найдено','Выберите другой фильтр.');
 }
 coverageNetwork.addEventListener('change',renderCoverage);coverageFilter.addEventListener('change',renderCoverage);
 coverageList.addEventListener('click',e=>{
  const material=e.target.closest('[data-coverage-product]');
  if(material){const product=summary?.products.find(p=>p.id===Number(material.dataset.coverageProduct));if(product)openDraft(product);return}
  const button=e.target.closest('[data-coverage-level]');if(!button||!summary)return;
  const network=summary.networks.find(n=>String(n.id)===coverageNetwork.value);if(!network)return;
  const level=Number(button.dataset.coverageLevel),assignment=summary.assignments.find(a=>a.network_id===network.id&&a.level===level);
  assignmentForm.elements.namedItem('network').value=String(network.id);assignmentForm.elements.namedItem('level').value=String(level);assignmentForm.elements.namedItem('product').value=assignment?String(assignment.product_id):'';
  assignmentForm.scrollIntoView({behavior:'smooth',block:'center'});assignmentForm.elements.namedItem('product').focus({preventScroll:true});
 });
 function handleFailure(error){
  if(error.status===401){const hadDraft=hasUnsavedAdminChanges();clearAdminData();content.hidden=true;login.hidden=false;message.textContent='Сессия завершилась. '+(hadDraft?'Несохранённые черновики этого кабинета очищены. ':'')+'Войдите снова и проверьте результат последнего действия перед повтором.'}
  else if(error.status===400)message.textContent='Не удалось сохранить: проверьте данные и повторите.';
  else message.textContent='Не удалось связаться с сервером. Проверьте соединение и повторите.';
 }
 function requestKey(current,body){
  const serial=JSON.stringify(body);
  if(current&&current.serial===serial)return current;
  return {serial,key:crypto.randomUUID().replaceAll('-','')};
 }
 function renderSponsorShowcase(){
  showcaseList.replaceChildren();
  const eligible=filterSponsorListings(sponsorRows,'','approved','all');
  const shown=filterSponsorListings(eligible,showcaseSearch.value,'approved',showcaseCategory.value);
  showcaseCount.textContent=`Показано: ${shown.length} из ${eligible.length} одобренных карточек`;
  if(!shown.length){const empty=document.createElement('div');empty.className='showcase-empty';empty.textContent=eligible.length?'По этому запросу карточек нет. Попробуйте изменить фильтр.':'Пока нет одобренных неархивных карточек.';showcaseList.append(empty);return}
  for(const item of shown){
   const card=document.createElement('article'),category=document.createElement('span'),title=document.createElement('h4'),author=document.createElement('strong'),description=document.createElement('p'),contact=document.createElement('span'),notice=document.createElement('small');
   card.className='showcase-card';category.className='sponsor-preview-category';category.textContent=sponsorCategories[item.category]||'Другое';title.textContent=item.title;author.textContent=item.author;description.textContent=item.description;contact.className='showcase-contact';contact.textContent=`Контакт для примера: ${item.contact}`;notice.textContent='Внутренний предпросмотр · не опубликовано';
   card.append(category,title,author,description,contact,notice);showcaseList.append(card);
  }
 }
 showcaseSearch.addEventListener('input',renderSponsorShowcase);showcaseCategory.addEventListener('change',renderSponsorShowcase);
 function renderSponsors(){
  renderSponsorShowcase();sponsorList.replaceChildren();
  const filtered=filterSponsorListings(sponsorRows,sponsorSearch.value,sponsorStatusFilter.value,sponsorCategoryFilter.value,sponsorReportFilter.value,sponsorListingScope);
  sponsorCount.textContent=`Показано: ${filtered.length} из ${sponsorRows.length} · на проверке: ${sponsorRows.filter(item=>!item.archived&&item.status==='pending').length} · в архиве: ${sponsorRows.filter(item=>item.archived).length}`;
  if(!sponsorRows.length){addRow(sponsorList,'Объявлений пока нет','Администратор может добавить виртуальный пример.');return}
  if(!filtered.length){addRow(sponsorList,'Объявления не найдены','Измените поиск или фильтры.');return}
  for(const item of filtered){
   const row=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),description=document.createElement('span'),contact=document.createElement('span'),actions=document.createElement('div');
   row.className='admin-row';title.textContent=item.title;meta.textContent=`${item.author} · ${sponsorCategories[item.category]||'Другое'} · ${item.archived?'В архиве · ранее: ':''}${sponsorStatuses[item.status]||item.status} · версия ${item.revision}`;
   description.className='sponsor-row-description';description.textContent=item.description;contact.textContent=`Контакт для примера: ${item.contact}`;actions.className='admin-sponsor-actions';
   const attribution=document.createElement('span');attribution.textContent=item.linked_participant_id?`Виртуальная связь: ${item.linked_participant_name} · ${item.linked_network_title} (не подтверждает личность)`:'Виртуальный участник не указан';
   if(!item.archived)for(const [status,label] of [['approved','Одобрить'],['rejected','Отклонить'],['pending','Вернуть на проверку']]){
    if(status===item.status)continue;const button=document.createElement('button');button.type='button';button.dataset.sponsorId=String(item.id);button.dataset.sponsorStatus=status;button.dataset.sponsorRevision=String(item.revision);button.textContent=label;actions.append(button);
   }
   const preview=document.createElement('details'),previewSummary=document.createElement('summary'),previewCard=document.createElement('article'),previewLabel=document.createElement('span'),previewTitle=document.createElement('strong'),previewAuthor=document.createElement('span'),previewDescription=document.createElement('p'),previewContact=document.createElement('span'),previewNote=document.createElement('small');
   preview.className='admin-sponsor-preview';previewSummary.textContent='Предпросмотр карточки';previewCard.className='sponsor-preview-card';
   previewLabel.className='sponsor-preview-category';previewLabel.textContent=sponsorCategories[item.category]||'Другое';previewTitle.textContent=item.title;previewAuthor.textContent=item.author;previewDescription.textContent=item.description;previewContact.textContent=`Контакт: ${item.contact}`;previewNote.textContent='Только для администратора. Карточка не опубликована.';
   previewCard.append(previewLabel,previewTitle,previewAuthor,previewDescription,previewContact,previewNote);preview.append(previewSummary,previewCard);
   if(!item.archived){const editButton=document.createElement('button');editButton.type='button';editButton.dataset.sponsorEdit=String(item.id);editButton.textContent='Изменить';actions.append(editButton)}
   const archiveButton=document.createElement('button');archiveButton.type='button';archiveButton.dataset.sponsorArchive=String(item.id);archiveButton.dataset.sponsorArchived=item.archived?'false':'true';archiveButton.dataset.sponsorRevision=String(item.revision);archiveButton.textContent=item.archived?'Вернуть из архива':'В архив';actions.append(archiveButton);
   if(item.archived){const removeButton=document.createElement('button');removeButton.type='button';removeButton.className='sponsor-remove';removeButton.dataset.sponsorRemove=String(item.id);removeButton.dataset.sponsorRevision=String(item.revision);removeButton.textContent='Удалить';actions.append(removeButton)}
   if(!item.archived){const linkButton=document.createElement('button');linkButton.type='button';linkButton.dataset.sponsorLink=String(item.id);linkButton.textContent='Связать участника';actions.append(linkButton)}
   const viewReports=document.createElement('button');viewReports.type='button';viewReports.dataset.sponsorViewReports=String(item.id);viewReports.textContent='Обращения по объявлению';actions.append(viewReports);
   const reportButton=document.createElement('button');reportButton.type='button';reportButton.dataset.sponsorReport=String(item.id);reportButton.textContent='Создать обращение';actions.append(reportButton);
   const levelButton=document.createElement('button');levelButton.type='button';levelButton.dataset.sponsorLevelPreview=String(item.id);levelButton.textContent='Проверить первый сундук';actions.append(levelButton);
   const versionsButton=document.createElement('button');versionsButton.type='button';versionsButton.dataset.sponsorVersions=String(item.id);versionsButton.textContent='Версии текста';actions.append(versionsButton);
   const historyButton=document.createElement('button');historyButton.type='button';historyButton.dataset.sponsorHistory=String(item.id);historyButton.textContent='История решения';actions.append(historyButton);
   const reportSummary=document.createElement('span');reportSummary.className='admin-form-note';reportSummary.textContent=`Виртуальные обращения: новых ${item.report_new_count}, на рассмотрении ${item.report_reviewing_count}, закрытых ${item.report_closed_count}. Это не решение о публикации.`;
   row.append(title,meta,description,contact,attribution,reportSummary,preview);
   if(!item.archived){
    const noteLabel=document.createElement('label'),noteInput=document.createElement('textarea');
    noteLabel.className='admin-sponsor-note';noteLabel.textContent='Внутренняя заметка к следующему решению (необязательно)';
    noteInput.dataset.sponsorNote=String(item.id);noteInput.maxLength=500;noteInput.rows=2;noteInput.value=sponsorNotes.get(item.id)||'';noteInput.placeholder='Без персональных данных. Видна только администратору.';
    noteLabel.append(noteInput);row.append(noteLabel);
    if(reportDraftStale(sponsorNoteRevisions,item.id,item.revision)){const warning=document.createElement('span');warning.className='admin-form-note';warning.textContent=`Объявление изменилось с версии ${sponsorNoteRevisions.get(item.id)} до версии ${item.revision}, пока заметка была черновиком. Проверьте заметку и историю перед решением.`;row.append(warning)}
   }
   if(item.archived&&sponsorNotes.has(item.id)){
    const label=document.createElement('label'),note=document.createElement('textarea'),clear=document.createElement('button');label.className='admin-sponsor-note';label.textContent='Несохранённая заметка: объявление в архиве, её можно скопировать';note.value=sponsorNotes.get(item.id);note.rows=2;note.readOnly=true;label.append(note);clear.type='button';clear.textContent='Очистить несохранённую заметку';clear.addEventListener('click',()=>{sponsorNotes.delete(item.id);sponsorNoteRevisions.delete(item.id);renderSponsors()});row.append(label);actions.append(clear);
   }
   row.append(actions);sponsorList.append(row);
  }
 }
 function renderSponsorOverview(){
  const summary=sponsorQueueOverview(sponsorRows);for(const key of ['pending','active','approved','archived'])document.querySelector(`#admin-sponsor-overview-${key}`).textContent=String(summary[key]);
  sponsorOverviewState.textContent=sponsorOverviewStale?'Список обращений мог измениться. Обновите объявления для новой сводки.':'Данные на момент загрузки объявлений; другие изменения могут ещё не отображаться.';
 }
 function markSponsorOverviewStale(){sponsorOverviewStale=true;if(!sponsorOverview.hidden)renderSponsorOverview()}
 document.querySelector('#admin-sponsor-overview-refresh').addEventListener('click',loadSponsors);
 function clearSponsorScope(){sponsorListingScope=null;sponsorScope.textContent='';sponsorScopeClear.hidden=true}
 sponsorScopeClear.addEventListener('click',()=>{clearSponsorScope();renderSponsors()});
 sponsorOverview.addEventListener('click',e=>{const button=e.target.closest('[data-sponsor-queue]');if(!button)return;const filter=sponsorQueueFilter(button.dataset.sponsorQueue);if(!filter||sponsorOverview.hidden)return;clearSponsorScope();sponsorSearch.value='';sponsorStatusFilter.value=filter.status;sponsorCategoryFilter.value='all';sponsorReportFilter.value=filter.reports;renderSponsors();sponsorMessage.textContent='Фильтр выбран по сводке. Список и счётчики отражают момент последней загрузки.';sponsorList.scrollIntoView({behavior:'smooth',block:'start'})});
 function invalidateSponsorList(){
  closeSponsorLevel();
  // Never display a stale approved card after a successful change when refresh fails.
  sponsorVersion++;sponsorRows=[];sponsorOverview.hidden=true;sponsorList.replaceChildren();sponsorList.hidden=true;sponsorTools.hidden=true;
  sponsorShowcase.hidden=true;showcaseList.replaceChildren();showcaseCount.textContent='';
 }
 async function loadSponsors(){
  const version=++sponsorVersion,generation=authGeneration;sponsorLoad.disabled=true;sponsorMessage.textContent='Загрузка…';
  try{const data=await request('/admin-api/sponsor-listings');if(version!==sponsorVersion||generation!==authGeneration)return;sponsorRows=data.listings;const listingIds=new Set(sponsorRows.map(item=>item.id));let discardedNotes=0;for(const id of sponsorNotes.keys())if(!listingIds.has(id)){if(sponsorNotes.get(id).trim())discardedNotes++;sponsorNotes.delete(id);sponsorNoteRevisions.delete(id)}sponsorOverviewStale=false;sponsorOverview.hidden=false;renderSponsorOverview();sponsorList.hidden=false;sponsorTools.hidden=false;sponsorShowcase.hidden=false;renderSponsors();sponsorMessage.textContent=discardedNotes?`Список доступен только администратору. Очищено несохранённых заметок для удалённых или недоступных объявлений: ${discardedNotes}.`:'Список доступен только администратору.';return true}
  catch(error){if(version===sponsorVersion&&generation===authGeneration){sponsorMessage.textContent='Не удалось загрузить объявления.';handleFailure(error)}}
  finally{if(version===sponsorVersion&&generation===authGeneration)sponsorLoad.disabled=false}
 }
 sponsorLoad.addEventListener('click',loadSponsors);sponsorSearch.addEventListener('input',renderSponsors);sponsorStatusFilter.addEventListener('change',renderSponsors);sponsorCategoryFilter.addEventListener('change',renderSponsors);sponsorReportFilter.addEventListener('change',renderSponsors);
 function sponsorFormValue(){return Object.fromEntries(['title','author','category','description','contact'].map(key=>[key,sponsorForm.elements.namedItem(key).value.trim()]))}
 function sponsorDirty(){return sponsorEditing!==null&&JSON.stringify(sponsorFormValue())!==sponsorOriginal}
 function sponsorNewHasDraft(){return sponsorEditing===null&&(['title','author','description','contact'].some(key=>sponsorForm.elements.namedItem(key).value.trim())||sponsorForm.elements.namedItem('category').selectedIndex>0)}
 function renderSponsorDiff(){
  sponsorDiffList.replaceChildren();if(!sponsorEditing)return;
  const changes=sponsorFieldChanges(JSON.parse(sponsorOriginal),sponsorFormValue());
  if(!changes.length){const empty=document.createElement('p');empty.className='admin-form-note';empty.textContent='Пока нет изменений.';sponsorDiffList.append(empty);return}
  const labels={title:'Название',author:'Автор',category:'Категория',description:'Описание',contact:'Контакт для примера'};
  for(const change of changes){
   const row=document.createElement('div'),heading=document.createElement('strong'),before=document.createElement('div'),after=document.createElement('div'),beforeLabel=document.createElement('small'),afterLabel=document.createElement('small'),beforeText=document.createElement('p'),afterText=document.createElement('p');
   row.className='admin-sponsor-diff-row';heading.textContent=labels[change.key];beforeLabel.textContent='Было';afterLabel.textContent='Станет';
   beforeText.textContent=(change.key==='category'?sponsorCategories[change.before]:change.before)||'Не указано';afterText.textContent=(change.key==='category'?sponsorCategories[change.after]:change.after)||'Не указано';
   before.append(beforeLabel,beforeText);after.append(afterLabel,afterText);row.append(heading,before,after);sponsorDiffList.append(row);
  }
 }
 function clearSponsorLatest(){sponsorLatestVersion++;sponsorLatestSnapshot=null;sponsorLatestAdopt.hidden=true;sponsorLatestState.textContent='';sponsorLatestDiff.replaceChildren();sponsorLatestButton.disabled=false}
 function sponsorFormChanged(){renderSponsorDiff();if(sponsorLatestState.textContent||sponsorLatestDiff.childNodes.length){clearSponsorLatest();sponsorLatestState.textContent='Черновик изменился. Для нового сравнения загрузите актуальную версию снова.'}}
 sponsorForm.addEventListener('input',sponsorFormChanged);sponsorForm.addEventListener('change',sponsorFormChanged);
 sponsorLatestButton.addEventListener('click',async()=>{
  if(!sponsorEditing||sponsorSaving)return;const editing=sponsorEditing,generation=authGeneration,version=++sponsorLatestVersion;sponsorLatestSnapshot=null;sponsorLatestAdopt.hidden=true;sponsorLatestButton.disabled=true;sponsorLatestDiff.replaceChildren();sponsorLatestState.textContent='Загрузка актуальной версии…';
  try{const data=await request('/admin-api/sponsor-listings');if(generation!==authGeneration||version!==sponsorLatestVersion||editing!==sponsorEditing)return;const current=data.listings.find(item=>item.id===editing.id);
   if(!current){sponsorLatestState.textContent='Объявление удалено или недоступно. Черновик остаётся в форме; сохранить его нельзя.';return}
   if(!current.archived&&current.revision!==editing.revision){sponsorLatestSnapshot={id:current.id,revision:current.revision,status:current.status,fields:sponsorVersionFields(current)};sponsorLatestAdopt.hidden=false}
   const changes=sponsorFieldChanges(sponsorVersionFields(current),sponsorFormValue());sponsorLatestState.textContent=`Версия на момент загрузки: ${current.revision}${current.archived?' · в архиве, сохранение недоступно':''}. Форма привязана к версии ${editing.revision}. Это сравнение не меняет привязку; данные могут снова измениться.`;
   if(!changes.length){addRow(sponsorLatestDiff,'Поля совпадают','Статус и другие метаданные могут отличаться.');return}
   const labels={title:'Название',author:'Автор',category:'Категория',description:'Описание',contact:'Контакт для примера'};
   for(const change of changes){const before=change.key==='category'?(sponsorCategories[change.before]||change.before):change.before,after=change.key==='category'?(sponsorCategories[change.after]||change.after):change.after;addRow(sponsorLatestDiff,labels[change.key],`На сервере: ${before||'не указано'}\nВ черновике: ${after||'не указано'}`)}
  }catch(error){if(generation!==authGeneration||version!==sponsorLatestVersion||editing!==sponsorEditing)return;sponsorLatestState.textContent='Не удалось загрузить актуальную версию. Черновик остаётся в форме.';handleFailure(error)}finally{if(generation===authGeneration&&version===sponsorLatestVersion)sponsorLatestButton.disabled=false}
 });

 sponsorLatestAdopt.addEventListener('click',()=>{
  const current=sponsorLatestSnapshot,editing=sponsorEditing;if(!current||!editing||sponsorSaving||current.id!==editing.id||current.revision===editing.revision)return;
  if(!confirm(`Привязать черновик объявления №${current.id} к версии ${current.revision}, показанной при последнем сравнении? Поля черновика сохранятся. При последующем сохранении они могут заменить отличающиеся данные этой версии; проверьте все поля. Само объявление сейчас не изменится и может снова измениться до сохранения.`))return;
  sponsorEditing={id:current.id,revision:current.revision,status:current.status};sponsorOriginal=JSON.stringify(current.fields);sponsorPending=null;document.querySelector('#admin-sponsor-form-title').textContent=`Редактирование · версия ${current.revision}`;clearSponsorLatest();renderSponsorDiff();sponsorMessage.textContent='Черновик привязан к проверенной версии. Объявление ещё не изменено; проверьте все поля перед сохранением.';
 });
 function sponsorSetBusy(busy){sponsorSaving=busy;sponsorForm.querySelectorAll('input,textarea,select,button').forEach(element=>element.disabled=busy)}
 function resetSponsorForm(){
  sponsorEditing=null;sponsorOriginal='';sponsorPending=null;clearSponsorLatest();sponsorLatest.hidden=true;sponsorForm.reset();
  document.querySelector('#admin-sponsor-form-title').textContent='Новый виртуальный пример';document.querySelector('#admin-sponsor-save').textContent='Добавить на проверку';
  document.querySelector('#admin-sponsor-edit-note').hidden=true;document.querySelector('#admin-sponsor-cancel').hidden=true;sponsorDiff.hidden=true;sponsorDiff.open=false;sponsorDiffList.replaceChildren();
 }
 function editSponsor(item){
  if(sponsorSaving||item.archived)return;
  if(sponsorEditing?.id===item.id&&sponsorDirty()){
   if(sponsorEditing.revision===item.revision){sponsorForm.scrollIntoView({behavior:'smooth',block:'center'});return true}
   sponsorMessage.textContent=`Объявление изменилось с версии ${sponsorEditing.revision} до ${item.revision}. Черновик сохранён в форме; скопируйте правки и заново откройте актуальную версию.`;sponsorForm.scrollIntoView({behavior:'smooth',block:'center'});return;
  }
  if((sponsorDirty()||sponsorNewHasDraft())&&!confirm('В форме есть несохранённые данные. Открыть другое объявление?'))return;
  clearSponsorLatest();sponsorLatest.hidden=false;sponsorEditing={id:item.id,revision:item.revision,status:item.status};sponsorPending=null;
  for(const key of ['title','author','category','description','contact'])sponsorForm.elements.namedItem(key).value=item[key];
  sponsorOriginal=JSON.stringify(sponsorFormValue());document.querySelector('#admin-sponsor-form-title').textContent=`Редактирование · версия ${item.revision}`;
  document.querySelector('#admin-sponsor-save').textContent='Сохранить изменения';document.querySelector('#admin-sponsor-edit-note').hidden=false;document.querySelector('#admin-sponsor-cancel').hidden=false;sponsorDiff.hidden=false;sponsorDiff.open=false;renderSponsorDiff();
  sponsorMessage.textContent='';sponsorForm.scrollIntoView({behavior:'smooth',block:'center'});sponsorForm.elements.namedItem('title').focus({preventScroll:true});return true;
 }
 document.querySelector('#admin-sponsor-cancel').addEventListener('click',()=>{if(sponsorSaving)return;if(sponsorDirty()&&!confirm('Отменить несохранённые изменения?'))return;resetSponsorForm();sponsorMessage.textContent='Редактирование отменено.'});
 sponsorForm.addEventListener('submit',async e=>{
  e.preventDefault();if(sponsorSaving||sponsorLinkSaving)return;const generation=authGeneration,editing=sponsorEditing,body=sponsorFormValue();
  if(!Object.values(body).every(Boolean)){sponsorMessage.textContent='Заполните все поля.';return}
  if(editing){
   if(JSON.stringify(body)===sponsorOriginal){sponsorMessage.textContent='Изменений нет.';return}
   if(!confirm('Сохранить изменения и вернуть объявление на проверку? Оно не будет опубликовано участникам.'))return;
   body.listing_id=editing.id;body.expected_revision=editing.revision;
  }
  sponsorSetBusy(true);sponsorMessage.textContent='Сохранение…';
  try{
   sponsorPending=requestKey(sponsorPending,body);
   await request(editing?'/admin-api/sponsor-edit':'/admin-api/sponsor-listings',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':sponsorPending.key},body:sponsorPending.serial});
   if(generation!==authGeneration)return;resetSponsorForm();closeSponsorHistory();closeSponsorVersions();closeSponsorLink();invalidateSponsorList();const loaded=await loadSponsors();if(generation===authGeneration)sponsorMessage.textContent=loaded?(editing?'Изменения сохранены, объявление возвращено на проверку.':'Пример добавлен на проверку. Участникам он не виден.'):'Изменения сохранены, но список не обновлён. Загрузите объявления заново.';
  }catch(error){if(generation===authGeneration){if(error.status===409){sponsorPending=null;sponsorMessage.textContent='Объявление изменено в другой вкладке. Скопируйте ваши правки, затем загрузите список и откройте актуальную версию.'}else{sponsorMessage.textContent='Не удалось сохранить пример. Проверьте данные и соединение.';handleFailure(error)}}}
  finally{if(generation===authGeneration)sponsorSetBusy(false)}
 });
 sponsorList.addEventListener('input',e=>{const input=e.target.closest('[data-sponsor-note]');if(!input)return;const id=Number(input.dataset.sponsorNote),item=sponsorRows.find(row=>row.id===id);if(!item)return;if(input.value){if(!sponsorNotes.has(id))sponsorNoteRevisions.set(id,item.revision);sponsorNotes.set(id,input.value)}else{sponsorNotes.delete(id);sponsorNoteRevisions.delete(id)}});
 sponsorList.addEventListener('click',async e=>{
  if(sponsorLinkSaving){sponsorMessage.textContent='Дождитесь сохранения связи.';return}
  const removeButton=e.target.closest('[data-sponsor-remove]');
  if(removeButton){
   const generation=authGeneration,body={listing_id:Number(removeButton.dataset.sponsorRemove),expected_revision:Number(removeButton.dataset.sponsorRevision)};
   if(sponsorEditing?.id===body.listing_id){sponsorMessage.textContent='Сначала закройте редактирование этого объявления.';return}
   if(reportBusy||appealBusy){sponsorMessage.textContent='Дождитесь сохранения обращения или запроса на пересмотр.';return}
   const hasAppealDraft=[...appealOutcomes.keys()].some(id=>appealOutcomeListings.get(id)===body.listing_id)||[...appealNotes.entries()].some(([id,note])=>appealNoteListings.get(id)===body.listing_id&&note.trim())||(appealReport?.listingId===body.listing_id&&appealFormHasDraft());
   const hasSponsorDraft=!!sponsorNotes.get(body.listing_id)?.trim();
   const hasReportDraft=[...reportOutcomes.keys()].some(id=>reportOutcomeListings.get(id)===body.listing_id)||[...reportNotes.entries()].some(([id,note])=>reportNoteListings.get(id)===body.listing_id&&note.trim())||(reportListing?.id===body.listing_id&&reportFormHasDraft());
   const removalWarning='Удалить архивное объявление, его текстовые версии, описания связанных обращений и запросов на пересмотр и заметки в их истории из текущей базы? Номера, статусы и отметки об итогах сохранятся, но изменить их будет нельзя. Действие нельзя отменить. Данные могут оставаться в старых копиях и файлах SQLite.';
   if(!confirm(removalWarning+(hasSponsorDraft?' Несохранённая заметка модерации по этому объявлению тоже будет очищена.':'')+(hasReportDraft?' Несохранённые заметки и черновик обращения по этому объявлению в кабинете тоже будут очищены.':'')+(hasAppealDraft?' Несохранённые черновики запросов на пересмотр по этому объявлению в кабинете тоже будут очищены.':'')))return;
   if(prompt('Для подтверждения введите УДАЛИТЬ')!=='УДАЛИТЬ')return;
   const action=`sponsor-remove:${body.listing_id}`;removeButton.disabled=true;sponsorRemoving=true;reportBusy=true;setReportFormBusy(true);setAppealFormBusy(true);if(!reportTools.hidden)renderReports();if(appealRows.length)renderAppeals();sponsorMessage.textContent='Удаление…';
   try{
    const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);
    await request('/admin-api/sponsor-remove',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});
    if(generation!==authGeneration)return;pendingActions.delete(action);if(sponsorListingScope===body.listing_id)clearSponsorScope();invalidateRemovedListingAppeals(body.listing_id);invalidateRemovedListingReports(body.listing_id);sponsorNotes.delete(body.listing_id);sponsorNoteRevisions.delete(body.listing_id);closeSponsorHistory();closeSponsorVersions();closeSponsorLink();resetSponsorRemovals();sponsorRemovalsMessage.textContent='Журнал изменился. Загрузите его заново.';invalidateSponsorList();
    const loaded=await loadSponsors();if(generation===authGeneration)sponsorMessage.textContent=loaded?'Объявление и его версии удалены из текущей базы. Старые копии не изменены.':'Удаление выполнено, но список не обновлён. Загрузите его заново.';
   }catch(error){if(generation!==authGeneration)return;if(error.status===409){pendingActions.delete(action);sponsorMessage.textContent='Объявление изменилось. Загрузите список заново.'}else{sponsorMessage.textContent='Не удалось удалить объявление. Перед повтором проверьте его состояние.';handleFailure(error)}}
   finally{if(generation===authGeneration){removeButton.disabled=false;sponsorRemoving=false;reportBusy=false;setReportFormBusy(false);setAppealFormBusy(false);if(!reportTools.hidden)renderReports();if(appealRows.length)renderAppeals()}}
   return;
  }
  const archiveButton=e.target.closest('[data-sponsor-archive]');
  if(archiveButton){
   const generation=authGeneration,body={listing_id:Number(archiveButton.dataset.sponsorArchive),archived:archiveButton.dataset.sponsorArchived==='true',expected_revision:Number(archiveButton.dataset.sponsorRevision)};
   if(!confirm(body.archived?'Переместить объявление в архив? Его данные и версии сохранятся. Несохранённая заметка останется в этом сеансе, но не будет сохранена вместе с архивированием.':'Вернуть объявление из архива на повторную проверку?'))return;
   const action=`sponsor-archive:${body.listing_id}:${body.archived}`;archiveButton.disabled=true;sponsorMessage.textContent='Сохранение…';
   try{
    const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);
    await request('/admin-api/sponsor-archive',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});
    if(generation!==authGeneration)return;pendingActions.delete(action);closeSponsorHistory();closeSponsorVersions();closeSponsorLink();invalidateSponsorList();const loaded=await loadSponsors();
    if(generation===authGeneration)sponsorMessage.textContent=loaded?(body.archived?'Объявление перемещено в архив. Данные сохранены.':'Объявление возвращено на проверку.'):'Изменение сохранено, но список не обновлён. Загрузите его заново.';
   }catch(error){if(generation!==authGeneration)return;if(error.status===409){pendingActions.delete(action);sponsorMessage.textContent='Объявление уже изменено. Загрузите список заново.'}else{sponsorMessage.textContent='Не удалось изменить архивный статус.';handleFailure(error)}}
   finally{if(generation===authGeneration)archiveButton.disabled=false}
   return;
  }
  const viewReports=e.target.closest('[data-sponsor-view-reports]');if(viewReports){const item=sponsorRows.find(x=>x.id===Number(viewReports.dataset.sponsorViewReports));if(item)openReportsForListing(item,viewReports);return}
  const reportButton=e.target.closest('[data-sponsor-report]');if(reportButton){if(reportBusy){reportMessage.textContent='Дождитесь сохранения обращения.';return}const item=sponsorRows.find(x=>x.id===Number(reportButton.dataset.sponsorReport));if(item){
   if(reportFormHasDraft()&&reportListing?.id===item.id){if(reportListing.revision!==item.revision){if(!confirm(`Объявление изменилось. Привязать черновик к версии ${item.revision}? Проверьте объявление и содержание обращения.`))return;closeReportPreview();reportListing={id:item.id,revision:item.revision};reportSelected.textContent=`Объявление №${item.id}: ${item.title} · версия ${item.revision}`;reportMessage.textContent='Версия обновлена в черновике. Обращение ещё не сохранено.'}reportForm.scrollIntoView({behavior:'smooth',block:'center'});return}
   if(reportFormHasDraft()&&!confirm('Заменить несохранённый черновик обращения?'))return;closeReportPreview();reportListing={id:item.id,revision:item.revision};reportForm.reset();reportSelected.textContent=`Объявление №${item.id}: ${item.title} · версия ${item.revision}`;reportForm.hidden=false;reportForm.scrollIntoView({behavior:'smooth',block:'center'})}return}
  const editButton=e.target.closest('[data-sponsor-edit]');if(editButton){const item=sponsorRows.find(x=>x.id===Number(editButton.dataset.sponsorEdit));if(item)editSponsor(item);return}
  const linkButton=e.target.closest('[data-sponsor-link]');if(linkButton){const item=sponsorRows.find(x=>x.id===Number(linkButton.dataset.sponsorLink));if(item)openSponsorLink(item);return}
  const levelButton=e.target.closest('[data-sponsor-level-preview]');if(levelButton){const item=sponsorRows.find(x=>x.id===Number(levelButton.dataset.sponsorLevelPreview));if(item)openSponsorLevel(item);return}
  const versionsButton=e.target.closest('[data-sponsor-versions]');if(versionsButton){const item=sponsorRows.find(x=>x.id===Number(versionsButton.dataset.sponsorVersions));if(item)openSponsorVersions(item);return}
  const historyButton=e.target.closest('[data-sponsor-history]');if(historyButton){const item=sponsorRows.find(x=>x.id===Number(historyButton.dataset.sponsorHistory));if(item)openSponsorHistory(item);return}
  const button=e.target.closest('[data-sponsor-id]');if(!button)return;
  const generation=authGeneration,body={listing_id:Number(button.dataset.sponsorId),status:button.dataset.sponsorStatus,expected_revision:Number(button.dataset.sponsorRevision)};
  if(sponsorApprovalChecking){sponsorMessage.textContent='Дождитесь проверки объявления.';return}
  if(body.status==='approved'){
   sponsorApprovalChecking=true;button.disabled=true;
   try{
    const loaded=await loadSponsors();if(!loaded||generation!==authGeneration)return;
    const current=sponsorRows.find(item=>item.id===body.listing_id);
    if(!current||current.archived||current.revision!==body.expected_revision){sponsorMessage.textContent='Объявление изменилось или недоступно. Проверьте его актуальное состояние.';return}
    if(!confirm(sponsorApprovalPrompt(current)))return;
   }finally{if(generation===authGeneration)sponsorApprovalChecking=false;button.disabled=false}
  }else if(!confirm(body.status==='rejected'?'Отклонить этот пример?':'Вернуть этот пример на проверку?'))return;
  const submittedNote=sponsorNotes.get(body.listing_id)||'';if(submittedNote.trim()&&reportDraftStale(sponsorNoteRevisions,body.listing_id,body.expected_revision)&&!confirm('Заметка создана для предыдущей версии объявления. Проверьте историю и её содержание. Всё равно сохранить решение с этой заметкой?'))return;body.note=submittedNote.trim();
  const action=`sponsor:${body.listing_id}:${body.status}`;button.disabled=true;sponsorMessage.textContent='Сохранение решения…';
  try{
   const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);
   await request('/admin-api/sponsor-moderate',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});
   if(generation!==authGeneration)return;pendingActions.delete(action);clearSavedReportNote(sponsorNotes,body.listing_id,submittedNote);if(!sponsorNotes.has(body.listing_id))sponsorNoteRevisions.delete(body.listing_id);closeSponsorHistory();closeSponsorVersions();closeSponsorLink();invalidateSponsorList();const loaded=await loadSponsors();if(generation===authGeneration)sponsorMessage.textContent=loaded?'Решение сохранено. Публичного размещения пока нет.':'Решение сохранено, но список не обновлён. Загрузите объявления заново.';
  }catch(error){if(generation!==authGeneration)return;if(error.status===409){pendingActions.delete(action);sponsorMessage.textContent='Объявление уже изменено. Загрузите список заново.'}else{sponsorMessage.textContent='Не удалось сохранить решение.';handleFailure(error)}}
  finally{if(generation===authGeneration)button.disabled=false}
 });
 function resetSponsorFeed(){sponsorFeedVersion++;sponsorFeedCursor=null;sponsorFeedApplied=null;sponsorFeedListing.value='';sponsorFeedAction.value='all';sponsorFeedListings.clear();sponsorFeedList.replaceChildren();sponsorFeedMessage.textContent='';sponsorFeedMore.hidden=true;sponsorFeedMore.disabled=false;sponsorFeedLoad.disabled=false;sponsorFeed.open=false}
 async function loadSponsorFeed(reset){
  let listingId=null;if(reset){try{listingId=parseSponsorFeedListingId(sponsorFeedListing.value)}catch{ sponsorFeedMessage.textContent='Введите корректный номер объявления.';return }}
  const before=reset?null:sponsorFeedCursor,generation=authGeneration,version=++sponsorFeedVersion;if(!reset&&!before)return;
  if(reset){sponsorFeedApplied={listingId,action:sponsorFeedAction.value};sponsorFeedCursor=null;sponsorFeedListings.clear();sponsorFeedList.replaceChildren();sponsorFeedMore.hidden=true}
  const query=new URLSearchParams();if(before)query.set('before',String(before));if(sponsorFeedApplied?.listingId)query.set('listing_id',String(sponsorFeedApplied.listingId));if(sponsorFeedApplied?.action&&sponsorFeedApplied.action!=='all')query.set('action',sponsorFeedApplied.action);
  sponsorFeedLoad.disabled=true;sponsorFeedMore.disabled=true;sponsorFeedMessage.textContent='Загрузка…';
  try{
   const data=await request(`/admin-api/sponsor-moderation-feed${query.size?`?${query}`:''}`);if(generation!==authGeneration||version!==sponsorFeedVersion)return;
   if(reset){sponsorFeedList.replaceChildren();sponsorFeedListings.clear()}
   const labels={create:'Создано',approve:'Одобрено',reject:'Отклонено',return:'Возвращено на проверку',edit:'Изменено',archive:'В архиве',unarchive:'Возвращено из архива',remove:'Удалено',link:'Виртуальная связь изменена',unlink:'Виртуальная связь снята'};
   if(reset&&!data.events.length)addRow(sponsorFeedList,'Записей по выбранным условиям нет','');
   for(const event of data.events){
    sponsorFeedListings.add(event.listing_id);const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),button=document.createElement('button'),date=new Date(event.created_at);row.className='admin-row admin-row-actions';
    title.textContent=`${labels[event.action]||'Действие'} · объявление №${event.listing_id}`;meta.textContent=`Версия ${event.revision} · ${event.actor} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}`;info.append(title,meta);button.type='button';button.className='admin-inline-action';button.dataset.sponsorFeedHistory=String(event.listing_id);button.textContent='История объявления';const actions=document.createElement('div'),reports=document.createElement('button'),open=document.createElement('button');actions.className='admin-sponsor-actions';open.type='button';open.className='admin-inline-action';open.dataset.sponsorFeedOpen=String(event.listing_id);open.textContent='Открыть объявление';reports.type='button';reports.dataset.sponsorFeedReports=String(event.listing_id);reports.textContent='События обращений';actions.append(open,button,reports);row.append(info,actions);sponsorFeedList.append(row);
   }
   sponsorFeedCursor=data.next_before;sponsorFeedMore.hidden=!sponsorFeedCursor;sponsorFeedMessage.textContent=`Применено: ${sponsorFeedApplied.listingId?'объявление №'+sponsorFeedApplied.listingId:'все объявления'} · ${sponsorFeedApplied.action==='all'?'все действия':labels[sponsorFeedApplied.action]||sponsorFeedApplied.action}. Для новых условий загрузите журнал заново.`;
  }catch(error){if(generation!==authGeneration||version!==sponsorFeedVersion)return;sponsorFeedMessage.textContent='Не удалось загрузить журнал.';handleFailure(error)}
  finally{if(generation===authGeneration&&version===sponsorFeedVersion){sponsorFeedLoad.disabled=false;sponsorFeedMore.disabled=false}}
 }
 sponsorFeedLoad.addEventListener('click',()=>loadSponsorFeed(true));sponsorFeedMore.addEventListener('click',()=>loadSponsorFeed(false));
 sponsorFeedList.addEventListener('click',async e=>{const open=e.target.closest('[data-sponsor-feed-open]');if(open){const id=Number(open.dataset.sponsorFeedOpen);if(!sponsorFeedListings.has(id))return;const generation=authGeneration,version=sponsorFeedVersion;open.disabled=true;try{const loaded=await loadSponsors();if(!loaded||generation!==authGeneration||version!==sponsorFeedVersion)return;const item=sponsorRows.find(row=>row.id===id);if(!item){sponsorFeedMessage.textContent='Объявление удалено или недоступно. История и события обращений остаются в журналах.';return}showSpecificSponsor(item.id)}finally{open.disabled=false}return}const reports=e.target.closest('[data-sponsor-feed-reports]');if(reports){const id=Number(reports.dataset.sponsorFeedReports);if(!sponsorFeedListings.has(id))return;reportFeed.open=true;reportFeedListing.value=String(id);reportFeedReport.value='';reportFeedStatus.value='all';loadReportFeed(true);reportFeed.scrollIntoView({behavior:'smooth',block:'start'});return}const button=e.target.closest('[data-sponsor-feed-history]');if(!button)return;const id=Number(button.dataset.sponsorFeedHistory);if(sponsorFeedListings.has(id))openSponsorHistory({id,title:`Объявление №${id}`})});
 function resetSponsorRemovals(){
  sponsorRemovalsVersion++;sponsorRemovalsCursor=null;sponsorRemovalIds.clear();sponsorRemovalsList.replaceChildren();sponsorRemovalsList.hidden=true;sponsorRemovalsMore.hidden=true;sponsorRemovalsMore.disabled=false;sponsorRemovalsLoad.disabled=false;sponsorRemovalsMessage.textContent='';
 }
 async function loadSponsorRemovals(reset){
  const before=reset?null:sponsorRemovalsCursor,version=++sponsorRemovalsVersion,generation=authGeneration;
  if(!reset&&!before)return;
  sponsorRemovalsLoad.disabled=true;sponsorRemovalsMore.disabled=true;sponsorRemovalsMore.hidden=true;sponsorRemovalsMessage.textContent='Загрузка…';
  if(reset){sponsorRemovalsCursor=null;sponsorRemovalIds.clear();sponsorRemovalsList.replaceChildren();sponsorRemovalsList.hidden=false;addRow(sponsorRemovalsList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/sponsor-removals${before?`?before=${before}`:''}`);
   if(version!==sponsorRemovalsVersion||generation!==authGeneration)return;
   if(reset)sponsorRemovalsList.replaceChildren();
   if(reset&&!data.events.length)addRow(sponsorRemovalsList,'Удалений пока нет','Записи появятся после удаления архивных объявлений.');
   for(const event of data.events){
    sponsorRemovalIds.add(event.listing_id);const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),note=document.createElement('span'),button=document.createElement('button'),date=new Date(event.created_at);
    row.className='admin-row admin-row-actions';title.textContent=`Удалённое объявление №${event.listing_id}`;note.textContent=`${event.actor} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}`;
    info.append(title,note);button.type='button';button.className='admin-inline-action';button.dataset.removedSponsorHistory=String(event.listing_id);button.textContent='История действий';row.append(info,button);sponsorRemovalsList.append(row);
   }
   sponsorRemovalsCursor=data.next_before;sponsorRemovalsMore.hidden=!sponsorRemovalsCursor;sponsorRemovalsMessage.textContent='Содержание удалённых карточек не отображается.';
  }catch(error){if(version!==sponsorRemovalsVersion||generation!==authGeneration)return;if(reset){sponsorRemovalsList.replaceChildren();addRow(sponsorRemovalsList,'Не удалось загрузить журнал','Попробуйте ещё раз.')}else sponsorRemovalsMore.hidden=false;sponsorRemovalsMessage.textContent='Не удалось загрузить журнал.';handleFailure(error)}
  finally{if(version===sponsorRemovalsVersion&&generation===authGeneration){sponsorRemovalsLoad.disabled=false;sponsorRemovalsMore.disabled=false}}
 }
 sponsorRemovalsLoad.addEventListener('click',()=>loadSponsorRemovals(true));
 sponsorRemovalsMore.addEventListener('click',()=>loadSponsorRemovals(false));
 sponsorRemovalsList.addEventListener('click',e=>{const button=e.target.closest('[data-removed-sponsor-history]');if(!button)return;const id=Number(button.dataset.removedSponsorHistory);if(sponsorRemovalIds.has(id))openSponsorHistory({id,title:`Удалённое объявление №${id}`})});
 function closeSponsorHistory(){
  sponsorHistoryVersion++;sponsorHistoryId=null;sponsorHistoryCursor=null;sponsorHistory.hidden=true;sponsorHistoryTitle.textContent='';sponsorHistoryList.replaceChildren();sponsorHistoryMore.hidden=true;sponsorHistoryMore.disabled=false;
 }
 async function loadSponsorHistory(reset){
  const id=sponsorHistoryId,before=reset?null:sponsorHistoryCursor,version=++sponsorHistoryVersion,generation=authGeneration;
  if(!id||(!reset&&!before))return;
  sponsorHistoryMore.hidden=true;sponsorHistoryMore.disabled=true;
  if(reset){sponsorHistoryList.replaceChildren();addRow(sponsorHistoryList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/sponsor-listings/${id}/history${before?`?before=${before}`:''}`);
   if(version!==sponsorHistoryVersion||generation!==authGeneration||id!==sponsorHistoryId)return;
   if(reset)sponsorHistoryList.replaceChildren();
   const labels={create:'Создано',approve:'Одобрено',reject:'Отклонено',return:'Возвращено на проверку',edit:'Изменено и возвращено на проверку',archive:'Перемещено в архив',unarchive:'Возвращено из архива на проверку',remove:'Удалено',link:'Связь с виртуальным участником изменена',unlink:'Связь с виртуальным участником снята'};
   if(reset&&!data.events.length)addRow(sponsorHistoryList,'История пуста','События не найдены.');
   for(const event of data.events){const date=new Date(event.created_at);const when=Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU');addRow(sponsorHistoryList,labels[event.action]||'Действие',`${event.actor} · версия ${event.revision} · ${when}${event.note?'\nЗаметка: '+event.note:''}`)}
   sponsorHistoryCursor=data.next_before;sponsorHistoryMore.hidden=!sponsorHistoryCursor;
  }catch(error){
   if(version!==sponsorHistoryVersion||generation!==authGeneration)return;
   if(reset){sponsorHistoryList.replaceChildren();addRow(sponsorHistoryList,'Не удалось загрузить историю','Закройте историю и попробуйте снова.')}else sponsorHistoryMore.hidden=false;
   handleFailure(error);
  }finally{if(version===sponsorHistoryVersion&&generation===authGeneration)sponsorHistoryMore.disabled=false}
 }
 function openSponsorHistory(item){
  sponsorHistoryId=item.id;sponsorHistoryCursor=null;sponsorHistoryTitle.textContent=item.title;sponsorHistory.hidden=false;loadSponsorHistory(true);sponsorHistory.scrollIntoView({behavior:'smooth',block:'start'});
 }
 document.querySelector('#admin-sponsor-history-close').addEventListener('click',closeSponsorHistory);
 sponsorHistoryMore.addEventListener('click',()=>loadSponsorHistory(false));
 function closeSponsorVersions(){
  sponsorVersionsVersion++;sponsorVersionRead++;selectedSponsorVersion=null;sponsorVersionCopy.disabled=true;sponsorVersionsId=null;sponsorVersionsCursor=null;sponsorVersions.hidden=true;sponsorVersionsTitle.textContent='';sponsorVersionsList.replaceChildren();sponsorVersionsMore.hidden=true;sponsorVersionsMore.disabled=false;sponsorVersionDetail.hidden=true;document.querySelector('#admin-sponsor-version-fields').replaceChildren();
 }
 async function loadSponsorVersions(reset){
  const id=sponsorVersionsId,before=reset?null:sponsorVersionsCursor,version=++sponsorVersionsVersion,generation=authGeneration;
  if(!id||(!reset&&!before))return;
  sponsorVersionsMore.hidden=true;sponsorVersionsMore.disabled=true;
  if(reset){sponsorVersionsList.replaceChildren();addRow(sponsorVersionsList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/sponsor-listings/${id}/versions${before?`?before=${before}`:''}`);
   if(version!==sponsorVersionsVersion||generation!==authGeneration||id!==sponsorVersionsId)return;
   if(reset)sponsorVersionsList.replaceChildren();
   if(reset&&!data.versions.length)addRow(sponsorVersionsList,'Снимков нет','Более ранние тексты не восстанавливаются.');
   for(const entry of data.versions){
    const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),note=document.createElement('span'),button=document.createElement('button'),date=new Date(entry.captured_at);
    row.className='admin-row admin-row-actions';title.textContent=`Версия ${entry.revision}`;note.textContent=`${entry.source==='migration'?'Состояние на момент обновления':entry.source==='create'?'Создание':'Изменение'}${entry.actor?' · '+entry.actor:''} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}`;
    info.append(title,note);button.type='button';button.className='admin-inline-action';button.dataset.sponsorVersionRevision=String(entry.revision);button.textContent='Посмотреть';row.append(info,button);sponsorVersionsList.append(row);
   }
   sponsorVersionsCursor=data.next_before;sponsorVersionsMore.hidden=!sponsorVersionsCursor;
  }catch(error){if(version!==sponsorVersionsVersion||generation!==authGeneration)return;if(reset){sponsorVersionsList.replaceChildren();addRow(sponsorVersionsList,'Не удалось загрузить версии','Закройте список и попробуйте снова.')}else sponsorVersionsMore.hidden=false;handleFailure(error)}
  finally{if(version===sponsorVersionsVersion&&generation===authGeneration)sponsorVersionsMore.disabled=false}
 }
 function openSponsorVersions(item){sponsorVersionsId=item.id;sponsorVersionsCursor=null;sponsorVersionRead++;selectedSponsorVersion=null;sponsorVersionCopy.disabled=true;sponsorVersionDetail.hidden=true;sponsorVersionsTitle.textContent=item.title;sponsorVersions.hidden=false;loadSponsorVersions(true);sponsorVersions.scrollIntoView({behavior:'smooth',block:'start'})}
 document.querySelector('#admin-sponsor-versions-close').addEventListener('click',closeSponsorVersions);
 sponsorVersionsMore.addEventListener('click',()=>loadSponsorVersions(false));
 sponsorVersionsList.addEventListener('click',async e=>{
  const button=e.target.closest('[data-sponsor-version-revision]');if(!button)return;
  const id=sponsorVersionsId,revision=Number(button.dataset.sponsorVersionRevision),read=++sponsorVersionRead,generation=authGeneration;
  if(!id||!Number.isInteger(revision)||revision<1)return;
  selectedSponsorVersion=null;sponsorVersionCopy.disabled=true;sponsorVersionDetail.hidden=false;document.querySelector('#admin-sponsor-version-heading').textContent='Загрузка…';document.querySelector('#admin-sponsor-version-note').textContent='';document.querySelector('#admin-sponsor-version-fields').replaceChildren();
  try{
   const data=await request(`/admin-api/sponsor-listings/${id}/versions/${revision}`);
   if(read!==sponsorVersionRead||generation!==authGeneration||id!==sponsorVersionsId)return;
   selectedSponsorVersion={listingId:id,revision:data.revision,fields:sponsorVersionFields(data)};sponsorVersionCopy.disabled=false;
   document.querySelector('#admin-sponsor-version-heading').textContent=`Версия ${data.revision}`;
   document.querySelector('#admin-sponsor-version-note').textContent=data.source==='migration'?'Снимок состояния при обновлении базы. Более ранние тексты неизвестны.':'Сохранённая копия текста. Статус модерации смотрите в истории решений.';
   const fields=document.querySelector('#admin-sponsor-version-fields');
   for(const [label,value] of [['Название',data.title],['Автор',data.author],['Категория',sponsorCategories[data.category]||data.category],['Описание',data.description],['Контакт для примера',data.contact]]){const row=document.createElement('div'),head=document.createElement('strong'),text=document.createElement('p');head.textContent=label;text.textContent=value;row.append(head,text);fields.append(row)}
  }catch(error){if(read!==sponsorVersionRead||generation!==authGeneration)return;document.querySelector('#admin-sponsor-version-heading').textContent='Не удалось загрузить версию';handleFailure(error)}
 });
 sponsorVersionCopy.addEventListener('click',()=>{
  const selected=selectedSponsorVersion;
  if(sponsorSaving||!selected||selected.listingId!==sponsorVersionsId)return;
  const current=sponsorRows.find(row=>row.id===selected.listingId);
  if(!current){sponsorMessage.textContent='Объявление не найдено. Загрузите список заново.';return}
  if(current.archived){sponsorMessage.textContent='Сначала верните объявление из архива на проверку.';return}
  if(!confirm('Перенести все поля этой версии, включая контакт, в форму? Текущее объявление не изменится до сохранения. При сохранении оно вернётся на проверку.'))return;
  if(!editSponsor(current))return;
  for(const [key,value] of Object.entries(selected.fields))sponsorForm.elements.namedItem(key).value=value;
  renderSponsorDiff();sponsorDiff.open=true;
  sponsorMessage.textContent=`Версия ${selected.revision} перенесена в форму. Проверьте сравнение и сохраните, если всё верно. Актуальность серверной версии проверится при сохранении.`;
 });
 function closeSponsorLevel(){sponsorLevelPreviewVersion++;sponsorLevelPreview.hidden=true;sponsorLevelTitle.textContent='';sponsorLevelResult.replaceChildren()}
 async function openSponsorLevel(item){
  const version=++sponsorLevelPreviewVersion,generation=authGeneration;
  sponsorLevelPreview.hidden=false;sponsorLevelTitle.textContent=item.title;sponsorLevelResult.replaceChildren();addRow(sponsorLevelResult,'Загрузка…','');sponsorLevelPreview.scrollIntoView({behavior:'smooth',block:'start'});
  try{
   const data=await request(`/admin-api/sponsor-listings/${item.id}/first-level-preview`);
   if(version!==sponsorLevelPreviewVersion||generation!==authGeneration)return;
   sponsorLevelResult.replaceChildren();
   addRow(sponsorLevelResult,'Состояние объявления',`${data.archived?'В архиве · ':''}${sponsorStatuses[data.status]||data.status} · версия ${data.revision}${data.revision!==item.revision?' · список изменился, обновите его':''}`);
   if(!data.linked){addRow(sponsorLevelResult,'Участник не указан','Свяжите виртуального участника, чтобы увидеть его состояние. Это не подтверждает право размещения.');return}
   addRow(sponsorLevelResult,'Виртуальный участник',`${data.participant_name} · ${data.network_title} · ${data.matrix_type==='start'?'Старт':'Масштаб'}`);
   addRow(sponsorLevelResult,'Первый сундук',data.first_level_open?'Открыт в виртуальной модели':'Не открыт в виртуальной модели');
   addRow(sponsorLevelResult,'Запись активации',data.has_activation_record?'В виртуальной истории есть запись первого уровня.':'Отдельной записи первого уровня нет. Сам по себе этот факт не подтверждает и не опровергает оплату.');
   if(data.visible_root)addRow(sponsorLevelResult,'Начало сети','Видимый корень может начинаться с открытого первого уровня без отдельной записи активации.');
   if(data.reconstructed)addRow(sponsorLevelResult,'Восстановленная сеть','История реконструирована из копии и может не отражать полную исходную хронологию.');
  }catch(error){if(version!==sponsorLevelPreviewVersion||generation!==authGeneration)return;sponsorLevelResult.replaceChildren();addRow(sponsorLevelResult,'Не удалось получить состояние','Обновите список и повторите запрос.');handleFailure(error)}
 }
 document.querySelector('#admin-sponsor-level-close').addEventListener('click',closeSponsorLevel);
 function closeSponsorLink(){
  sponsorLinkVersion++;sponsorLinkItem=null;sponsorLinkPeople=[];sponsorLinkSaving=false;sponsorLink.hidden=true;sponsorLinkNetwork.replaceChildren();sponsorLinkPerson.replaceChildren();sponsorLinkPerson.disabled=true;sponsorLinkSave.disabled=true;sponsorLinkRemove.hidden=true;sponsorLinkRemove.disabled=false;sponsorLinkNetwork.disabled=false;sponsorLinkMessage.textContent='';document.querySelector('#admin-sponsor-link-title').textContent='';
 }
 async function loadSponsorLinkPeople(preselect=null){
  const version=++sponsorLinkVersion,network=sponsorLinkNetwork.value,generation=authGeneration;
  sponsorLinkPeople=[];setOptions(sponsorLinkPerson,[],'Сначала выберите матрицу');sponsorLinkPerson.disabled=true;sponsorLinkSave.disabled=true;
  if(!network){sponsorLinkMessage.textContent='';return}
  sponsorLinkMessage.textContent='Загрузка участников…';
  try{
   const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/participants`);
   if(version!==sponsorLinkVersion||generation!==authGeneration||network!==sponsorLinkNetwork.value||!sponsorLinkItem)return;
   sponsorLinkPeople=data.participants;setOptions(sponsorLinkPerson,sponsorLinkPeople.map(person=>({id:person.id,title:`${person.name} · уровень ${person.active_level}`})),'Выберите участника');
   if(preselect!==null&&sponsorLinkPeople.some(person=>String(person.id)===String(preselect)))sponsorLinkPerson.value=String(preselect);
   sponsorLinkPerson.disabled=false;sponsorLinkSave.disabled=!sponsorLinkPerson.value;sponsorLinkMessage.textContent=sponsorLinkPeople.length?'Выберите виртуального участника.':'В этой матрице нет доступных участников.';
  }catch(error){if(version!==sponsorLinkVersion||generation!==authGeneration)return;sponsorLinkMessage.textContent='Не удалось загрузить участников.';handleFailure(error)}
 }
 function openSponsorLink(item){
  if(sponsorLinkSaving||item.archived)return;
  sponsorLinkVersion++;sponsorLinkItem={id:item.id,revision:item.revision,networkId:item.linked_network_id,participantId:item.linked_participant_id};sponsorLink.hidden=false;
  document.querySelector('#admin-sponsor-link-title').textContent=`${item.title} · версия ${item.revision}`;
  setOptions(sponsorLinkNetwork,summary?.networks||[],'Выберите матрицу');sponsorLinkNetwork.value=item.linked_network_id?String(item.linked_network_id):'';
  sponsorLinkRemove.hidden=!item.linked_participant_id;sponsorLinkRemove.disabled=false;sponsorLinkNetwork.disabled=false;loadSponsorLinkPeople(item.linked_participant_id);sponsorLink.scrollIntoView({behavior:'smooth',block:'start'});
 }
 sponsorLinkNetwork.addEventListener('change',()=>loadSponsorLinkPeople());
 sponsorLinkPerson.addEventListener('change',()=>{sponsorLinkSave.disabled=!sponsorLinkPeople.some(person=>String(person.id)===sponsorLinkPerson.value)});
 document.querySelector('#admin-sponsor-link-close').addEventListener('click',()=>{if(!sponsorLinkSaving)closeSponsorLink()});
 async function saveSponsorLink(remove){
  if(!sponsorLinkItem||sponsorLinkSaving||sponsorSaving)return;
  const item=sponsorLinkItem,network=remove?null:Number(sponsorLinkNetwork.value),person=remove?null:Number(sponsorLinkPerson.value),generation=authGeneration;
  if(!remove&&(!summary?.networks.some(n=>n.id===network)||!sponsorLinkPeople.some(p=>p.id===person))){sponsorLinkMessage.textContent='Выберите матрицу и участника.';return}
  if(!remove&&network===item.networkId&&person===item.participantId){sponsorLinkMessage.textContent='Связь не изменилась.';return}
  if(!confirm(remove?'Снять виртуальную связь и вернуть объявление на проверку?':'Сохранить виртуальную связь и вернуть объявление на проверку? Это не подтверждение личности или права публикации.'))return;
  const body={listing_id:item.id,expected_revision:item.revision,network_id:network,participant_id:person},action=`sponsor-link:${item.id}`;
  sponsorLinkSaving=true;sponsorLinkNetwork.disabled=true;sponsorLinkPerson.disabled=true;sponsorLinkSave.disabled=true;sponsorLinkRemove.disabled=true;sponsorLinkMessage.textContent='Сохранение…';
  try{
   const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);
   await request('/admin-api/sponsor-link',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});
   if(generation!==authGeneration)return;pendingActions.delete(action);closeSponsorLink();closeSponsorHistory();closeSponsorVersions();invalidateSponsorList();
   const loaded=await loadSponsors();if(generation===authGeneration)sponsorMessage.textContent=loaded?'Виртуальная связь сохранена. Объявление возвращено на проверку.':'Связь сохранена, но список не обновлён. Загрузите его заново.';
  }catch(error){if(generation!==authGeneration)return;if(error.status===409){pendingActions.delete(action);sponsorLinkMessage.textContent='Объявление изменилось. Закройте форму, загрузите список и повторите.'}else{sponsorLinkMessage.textContent='Не удалось сохранить связь.';handleFailure(error)}}
  finally{if(generation===authGeneration&&sponsorLinkItem===item){sponsorLinkSaving=false;sponsorLinkNetwork.disabled=false;sponsorLinkPerson.disabled=false;sponsorLinkSave.disabled=!sponsorLinkPerson.value;sponsorLinkRemove.disabled=false}}
 }
 sponsorLinkSave.addEventListener('click',()=>saveSponsorLink(false));sponsorLinkRemove.addEventListener('click',()=>saveSponsorLink(true));
 function resetReports(){reportEpoch++;resetReportFeed();closeReportPreview();setReportFormBusy(false);reportVersion++;reportListing=null;reportListingId=null;reportSpecificId=null;reportListingScope.textContent='';reportListingClear.hidden=true;reportRows=[];reportBusy=false;reportForm.reset();reportForm.hidden=true;reportSelected.textContent='';reportList.replaceChildren();reportNotes.clear();reportNoteRevisions.clear();reportNoteListings.clear();reportOutcomes.clear();reportOutcomeRevisions.clear();reportOutcomeListings.clear();reportTools.hidden=true;reportSearch.value='';reportStatusFilter.value='all';reportOutcomeFilter.value='all';reportListingFilter.value='all';reportCategoryFilter.value='all';reportAppealFilter.value='all';reportSort.value='newest';reportCount.textContent='';reportOutcomeCount.textContent='';reportLoadedTime=null;reportLoadedAt.textContent='';reportMessage.textContent='';reportSnapshot.textContent='';reportAppealCountsStale=false;reportLoad.disabled=false;reportForm.querySelector('button[type="submit"]').disabled=false}
 function invalidateRemovedListingReports(listingId){
  reportEpoch++;reportVersion++;resetReportFeed();closeReportPreview();
  for(const report of reportRows)if(report.listing_id===listingId)pendingActions.delete(`report-status:${report.id}`);
  pendingActions.delete(`report-create:${listingId}`);discardListingReportDrafts(reportNotes,reportNoteRevisions,reportNoteListings,listingId);discardListingReportDrafts(reportOutcomes,reportOutcomeRevisions,reportOutcomeListings,listingId);
  if(reportListing?.id===listingId){reportListing=null;reportForm.reset();reportForm.hidden=true;reportSelected.textContent=''}
  reportRows=[];reportList.replaceChildren();reportTools.hidden=true;reportListingId=null;reportSpecificId=null;reportListingScope.textContent='';reportListingClear.hidden=true;reportCount.textContent='';reportOutcomeCount.textContent='';reportLoadedTime=null;reportLoadedAt.textContent='';reportSnapshot.textContent='';reportAppealCountsStale=false;reportLoad.disabled=false;reportMessage.textContent='Объявление удалено. Загрузите обращения заново; черновики по другим объявлениям сохранены.';
 }
 function reportFormHasDraft(){return moderationFormHasDraft(reportForm.hidden,reportForm.elements.namedItem('description').value,reportForm.elements.namedItem('category').selectedIndex)}
 function appealFormHasDraft(){return moderationFormHasDraft(appealForm.hidden,appealForm.elements.namedItem('description').value,appealForm.elements.namedItem('party').selectedIndex)}
 function setReportFormBusy(busy){for(const control of reportForm.elements)control.disabled=busy}
 document.querySelector('#admin-report-cancel').addEventListener('click',()=>{if(reportBusy)return;if(reportFormHasDraft()&&!confirm('Отменить несохранённый черновик обращения?'))return;closeReportPreview();reportListing=null;reportForm.reset();reportForm.hidden=true;reportSelected.textContent=''});
 function closeReportPreview(){reportPreviewVersion++;reportPreviewItem=null;reportPreviewContent.replaceChildren();reportPreview.hidden=true;reportAdopt.hidden=true;reportRecheck.disabled=false}
 reportRecheck.addEventListener('click',async()=>{
  if(reportBusy||!reportListing)return;const selection=reportListing,generation=authGeneration,version=++reportPreviewVersion;reportPreviewItem=null;reportPreviewContent.replaceChildren();reportPreview.hidden=false;reportAdopt.hidden=true;reportRecheck.disabled=true;addRow(reportPreviewContent,'Загрузка…','');
  try{
   const loaded=await loadSponsors();if(generation!==authGeneration||version!==reportPreviewVersion||selection!==reportListing)return;
   reportPreviewContent.replaceChildren();if(!loaded){addRow(reportPreviewContent,'Не удалось обновить объявление','Черновик сохранён в форме.');return}
   const item=sponsorRows.find(row=>row.id===selection.id);if(!item){addRow(reportPreviewContent,'Объявление недоступно','Создать обращение к удалённому объявлению нельзя. Черновик остаётся в форме.');return}
   addRow(reportPreviewContent,`Объявление №${item.id} · версия ${item.revision}`,`${item.archived?'В архиве · ':''}${sponsorStatuses[item.status]||item.status}`);
   addRow(reportPreviewContent,'Название',item.title);addRow(reportPreviewContent,'Автор',item.author);addRow(reportPreviewContent,'Категория',sponsorCategories[item.category]||item.category);addRow(reportPreviewContent,'Описание',item.description);addRow(reportPreviewContent,'Контакт для примера',item.contact);
   if(item.revision!==selection.revision){reportPreviewItem={id:item.id,revision:item.revision,title:item.title};reportAdopt.hidden=false}else addRow(reportPreviewContent,'Версия не изменилась','Можно продолжить работу с черновиком.');
  }finally{if(generation===authGeneration&&version===reportPreviewVersion)reportRecheck.disabled=false}
 });
 reportAdopt.addEventListener('click',()=>{if(reportBusy||!reportListing||!reportPreviewItem||reportListing.id!==reportPreviewItem.id)return;const item=reportPreviewItem;if(!confirm(`Привязать черновик обращения к версии ${item.revision} объявления №${item.id}? Проверьте, что описание обращения по-прежнему соответствует объявлению.`))return;reportListing={id:item.id,revision:item.revision};reportSelected.textContent=`Объявление №${item.id}: ${item.title} · версия ${item.revision}`;closeReportPreview();reportMessage.textContent='Версия обновлена в черновике. Изменения ещё не сохранены.'});
 function closeReportFeedHistory(){reportFeedHistoryVersion++;reportFeedHistory.hidden=true;reportFeedHistoryTitle.textContent='';reportFeedHistoryList.replaceChildren()}
 function resetReportFeed(){reportFeedVersion++;reportFeedCursor=null;reportFeedApplied=null;reportFeedListing.value='';reportFeedReport.value='';reportFeedStatus.value='all';reportFeedIds.clear();reportFeedListingIds.clear();closeReportFeedHistory();reportFeedList.replaceChildren();reportFeedMessage.textContent='';reportFeedMore.hidden=true;reportFeedMore.disabled=false;reportFeedLoad.disabled=false;reportFeed.open=false}
 async function loadReportFeed(reset){
  let listingId=null,reportId=null;if(reset){try{listingId=parseSponsorFeedListingId(reportFeedListing.value);reportId=parseSponsorFeedListingId(reportFeedReport.value)}catch{reportFeedMessage.textContent='Введите корректные номера объявления и обращения.';return}}
  const before=reset?null:reportFeedCursor,generation=authGeneration,version=++reportFeedVersion;if(!reset&&!before)return;
  if(reset){reportFeedApplied={listingId,reportId,status:reportFeedStatus.value};reportFeedCursor=null;reportFeedIds.clear();reportFeedListingIds.clear();reportFeedList.replaceChildren();reportFeedMore.hidden=true;closeReportFeedHistory()}
  const query=new URLSearchParams();if(before)query.set('before',String(before));if(reportFeedApplied?.listingId)query.set('listing_id',String(reportFeedApplied.listingId));if(reportFeedApplied?.reportId)query.set('report_id',String(reportFeedApplied.reportId));if(reportFeedApplied?.status&&reportFeedApplied.status!=='all')query.set('status',reportFeedApplied.status);
  reportFeedLoad.disabled=true;reportFeedMore.disabled=true;reportFeedMessage.textContent='Загрузка…';
  try{const data=await request(`/admin-api/sponsor-report-feed${query.size?`?${query}`:''}`);if(generation!==authGeneration||version!==reportFeedVersion)return;
   if(reset){reportFeedIds.clear();reportFeedListingIds.clear();reportFeedList.replaceChildren()}if(reset&&!data.events.length)addRow(reportFeedList,'Записей по выбранным условиям нет','');
   for(const event of data.events){reportFeedIds.add(event.report_id);reportFeedListingIds.add(event.listing_id);const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),button=document.createElement('button'),date=new Date(event.created_at);row.className='admin-row admin-row-actions';
    title.textContent=`Обращение №${event.report_id} · объявление №${event.listing_id}${event.listing_removed?' · удалено':''}`;meta.textContent=`${event.revision===1?'Создано':reportStatuses[event.status]||event.status} · версия ${event.revision} · ${event.actor} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}`;info.append(title,meta);button.type='button';button.className='admin-inline-action';button.dataset.reportFeedHistory=String(event.report_id);button.textContent='История обращения';const actions=document.createElement('div'),listing=document.createElement('button'),open=document.createElement('button');actions.className='admin-sponsor-actions';open.type='button';open.className='admin-inline-action';open.dataset.reportFeedOpen=String(event.report_id);open.textContent='Открыть обращение';listing.type='button';listing.dataset.reportFeedListing=String(event.listing_id);listing.textContent='Действия с объявлением';actions.append(open,button,listing);row.append(info,actions);reportFeedList.append(row)}
   reportFeedCursor=data.next_before;reportFeedMore.hidden=!reportFeedCursor;reportFeedMessage.textContent=`Применено: ${reportFeedApplied.listingId?'объявление №'+reportFeedApplied.listingId:'все объявления'} · ${reportFeedApplied.reportId?'обращение №'+reportFeedApplied.reportId:'все обращения'} · ${reportFeedApplied.status==='all'?'все статусы':reportStatuses[reportFeedApplied.status]}. Для новых условий загрузите журнал заново.`;
  }catch(error){if(generation!==authGeneration||version!==reportFeedVersion)return;reportFeedMessage.textContent='Не удалось загрузить журнал.';handleFailure(error)}finally{if(generation===authGeneration&&version===reportFeedVersion){reportFeedLoad.disabled=false;reportFeedMore.disabled=false}}
 }
 reportFeedLoad.addEventListener('click',()=>loadReportFeed(true));reportFeedMore.addEventListener('click',()=>loadReportFeed(false));document.querySelector('#admin-report-feed-history-close').addEventListener('click',closeReportFeedHistory);
 reportFeedList.addEventListener('click',async e=>{const open=e.target.closest('[data-report-feed-open]');if(open){const id=Number(open.dataset.reportFeedOpen);if(!reportFeedIds.has(id))return;const generation=authGeneration,version=reportFeedVersion,epoch=reportEpoch;open.disabled=true;try{const loaded=await loadReports();if(!loaded||generation!==authGeneration||version!==reportFeedVersion||epoch!==reportEpoch)return;if(!reportRows.some(item=>item.id===id)){reportFeedMessage.textContent='Обращение не найдено. Обновите журнал.';return}showSpecificReport(id)}finally{open.disabled=false}return}const listing=e.target.closest('[data-report-feed-listing]');if(listing){const id=Number(listing.dataset.reportFeedListing);if(!reportFeedListingIds.has(id))return;sponsorFeed.open=true;sponsorFeedListing.value=String(id);sponsorFeedAction.value='all';loadSponsorFeed(true);sponsorFeed.scrollIntoView({behavior:'smooth',block:'start'});return}const button=e.target.closest('[data-report-feed-history]');if(!button)return;const id=Number(button.dataset.reportFeedHistory);if(!reportFeedIds.has(id))return;
  const generation=authGeneration,version=++reportFeedHistoryVersion;reportFeedHistory.hidden=false;reportFeedHistoryTitle.textContent=`История обращения №${id}`;reportFeedHistoryList.replaceChildren();addRow(reportFeedHistoryList,'Загрузка…','');
  try{const data=await request(`/admin-api/sponsor-reports/${id}/history`);if(generation!==authGeneration||version!==reportFeedHistoryVersion)return;reportFeedHistoryList.replaceChildren();for(const event of data.events){const date=new Date(event.created_at),time=Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU');addRow(reportFeedHistoryList,`${reportStatuses[event.status]||event.status} · версия ${event.revision}${event.status==='closed'?' · итог: '+(reportOutcomeLabels[event.outcome]||'не указан'):''}`,`${event.actor} · ${time}${event.note?'\nЗаметка: '+event.note:''}`)}}
  catch(error){if(generation!==authGeneration||version!==reportFeedHistoryVersion)return;reportFeedHistoryList.replaceChildren();addRow(reportFeedHistoryList,'Не удалось загрузить историю','Попробуйте ещё раз.');handleFailure(error)}
 });
 async function loadReports(){
  const generation=authGeneration,version=++reportVersion;reportLoad.disabled=true;reportMessage.textContent='Загрузка…';
  try{const data=await request('/admin-api/sponsor-reports');if(generation!==authGeneration||version!==reportVersion)return;reportRows=data.reports;reportLoadedTime=new Date();reportLoadedAt.textContent=snapshotLoadedLabel(reportLoadedTime);reportAppealCountsStale=false;renderReportSnapshot();const editableIds=new Set(reportRows.filter(item=>!item.listing_removed).map(item=>item.id));for(const id of reportNotes.keys())if(!editableIds.has(id)){reportNotes.delete(id);reportNoteRevisions.delete(id);reportNoteListings.delete(id)}for(const id of reportOutcomes.keys())if(!editableIds.has(id)){reportOutcomes.delete(id);reportOutcomeRevisions.delete(id);reportOutcomeListings.delete(id)}reportTools.hidden=false;renderReports();const capacity=reportCapacity(reportRows);reportMessage.textContent=`Записей: ${capacity.used} из 200 · свободно: ${capacity.remaining} · записей по удалённым объявлениям: ${capacity.removed} · с заполненной историей: ${capacity.exhausted}. Данные на момент загрузки.`;return true}
  catch(error){if(generation!==authGeneration||version!==reportVersion)return;reportMessage.textContent='Не удалось загрузить обращения.';if(reportLoadedTime)reportLoadedAt.textContent=snapshotLoadedLabel(reportLoadedTime,true);handleFailure(error)}
  finally{if(generation===authGeneration&&version===reportVersion)reportLoad.disabled=false}
 }
 async function openReportsForListing(item,button){
  const generation=authGeneration;button.disabled=true;
  try{const loaded=await loadReports();if(!loaded||generation!==authGeneration)return;reportListingId=item.id;reportSpecificId=null;reportSearch.value='';reportStatusFilter.value='all';reportOutcomeFilter.value='all';reportListingFilter.value='all';reportCategoryFilter.value='all';reportAppealFilter.value='all';reportSort.value='newest';reportListingScope.textContent=`Только объявление №${item.id}`;reportListingClear.hidden=false;renderReports();document.querySelector('#admin-reports').scrollIntoView({behavior:'smooth',block:'start'})}
  finally{button.disabled=false}
 }
 reportListingClear.addEventListener('click',()=>{reportListingId=null;reportSpecificId=null;reportListingScope.textContent='';reportListingClear.hidden=true;renderReports()});
 reportLoad.addEventListener('click',loadReports);
 for(const input of [reportSearch,reportStatusFilter,reportOutcomeFilter,reportListingFilter,reportCategoryFilter,reportAppealFilter,reportSort])input.addEventListener(input===reportSearch?'input':'change',renderReports);
 function renderReportSnapshot(){reportSnapshot.textContent=reportAppealCountsStale?'Счётчики запросов на пересмотр могли измениться. Обновите обращения.':'Счётчики запросов на пересмотр показывают состояние при загрузке обращений; данные могут измениться в другом сеансе.'}
 function markReportAppealCountsStale(){reportAppealCountsStale=true;if(!reportTools.hidden)renderReportSnapshot()}
 function renderReports(){
  reportList.replaceChildren();
  const shown=sortSponsorReports(filterSponsorReports(reportRows,reportSearch.value,reportStatusFilter.value,reportListingFilter.value,reportListingId,reportCategoryFilter.value,reportSpecificId,reportAppealFilter.value,reportOutcomeFilter.value),reportSort.value);
  const count=status=>reportRows.filter(item=>!item.listing_removed&&item.status===status).length;
  reportCount.textContent=`Показано: ${shown.length} из ${reportRows.length} · по существующим объявлениям: новых ${count('new')}, на рассмотрении ${count('reviewing')}, закрытых ${count('closed')} · с удалёнными объявлениями: ${reportRows.filter(item=>item.listing_removed).length}`;
  const outcomes=closedOutcomeCounts(shown,'confirmed','not_confirmed');reportOutcomeCount.textContent=`Среди показанных закрытых обращений: подтверждено ${outcomes.first} · не подтвердилось ${outcomes.second} · без отметки ${outcomes.unspecified}. Только виртуальные данные при последней загрузке.`;
  if(!shown.length){const empty=document.createElement('p');empty.textContent=reportRows.length?'По выбранным условиям обращений нет.':'Обращений пока нет.';reportList.append(empty)}
  for(const item of shown){
   const row=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),description=document.createElement('p'),actions=document.createElement('div'),history=document.createElement('div');row.className='admin-row';actions.className='admin-sponsor-actions';
   title.textContent=`Обращение №${item.id} · ${item.listing_removed?'Удалённое объявление':item.listing_title} №${item.listing_id}`;
   meta.textContent=`${reportCategories[item.category]||item.category} · ${reportStatuses[item.status]||item.status} · версия обращения ${item.revision} · версия объявления при создании ${item.listing_revision}`;
   description.textContent=item.listing_removed?'Текст очищен при удалении объявления. Изменение статуса недоступно.':item.description;row.append(title,meta,description);
   const time=document.createElement('span'),formatTime=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')};time.className='admin-form-note';time.textContent=`Создано: ${formatTime(item.created_at)} · последнее обновление: ${formatTime(item.updated_at)} · время устройства`;row.append(time);
   const context=document.createElement('span');context.className='admin-form-note';
   if(item.listing_removed)context.textContent='Объявление удалено; его текущая версия недоступна.';
   else if(item.listing_current_revision!==item.listing_revision)context.textContent=`Объявление изменилось после создания обращения: текущая версия при загрузке ${item.listing_current_revision}${item.listing_archived?' · в архиве':''}. Изменение версии может означать не только правку текста. Проверьте историю и версии объявления перед решением.`;
   else context.textContent=`Версия объявления на момент загрузки совпадает с версией при создании обращения${item.listing_archived?' · в архиве':''}. Данные могли измениться после загрузки.`;
   row.append(context);
   const historyLimit=document.createElement('span');historyLimit.className='admin-form-note';historyLimit.textContent=`История: ${item.revision} из 100 записей${item.listing_removed?' · изменение статуса недоступно':item.revision>=100?' · лимит достигнут, изменение статуса недоступно':` · осталось изменений статуса: ${100-item.revision}`}.`;
   row.append(historyLimit);
   if(item.status==='closed'){const outcome=document.createElement('span');outcome.className='admin-form-note';outcome.textContent=`Виртуальный итог: ${reportOutcomeLabels[item.outcome]||'не указан'}. Он не меняет объявление и не подтверждает реальное нарушение.`;row.append(outcome)}
   if(!item.listing_removed&&(item.status==='closed'||item.revision>=100)&&reportOutcomes.has(item.id)){const draft=document.createElement('span'),discard=document.createElement('button');draft.className='admin-form-note';draft.textContent=`Несохранённый выбор итога: ${reportOutcomeLabels[reportOutcomes.get(item.id)]}. Его нельзя применить к текущему статусу без нового изменения.`;discard.type='button';discard.textContent='Очистить несохранённый выбор';discard.addEventListener('click',()=>{reportOutcomes.delete(item.id);reportOutcomeRevisions.delete(item.id);reportOutcomeListings.delete(item.id);renderReports()});row.append(draft);actions.append(discard)}
   const appealSummary=document.createElement('span');appealSummary.className='admin-form-note';appealSummary.textContent=`Виртуальные запросы на пересмотр: новых ${item.appeal_new_count}, на рассмотрении ${item.appeal_reviewing_count}, закрытых ${item.appeal_closed_count}. Счётчики справочные и не меняют статус обращения.`;row.append(appealSummary);
   if(!item.listing_removed&&(item.revision<100||reportNotes.get(item.id))){const label=document.createElement('label'),note=document.createElement('textarea');label.textContent=item.revision>=100?'Несохранённая заметка: лимит достигнут, её можно скопировать':'Заметка к смене статуса (необязательно)';note.maxLength=500;note.rows=2;note.value=reportNotes.get(item.id)||'';note.readOnly=item.revision>=100;note.disabled=sponsorRemoving;note.addEventListener('input',()=>{if(!reportNotes.get(item.id))reportNoteRevisions.set(item.id,item.revision);if(note.value){reportNotes.set(item.id,note.value);reportNoteListings.set(item.id,item.listing_id)}else{reportNotes.delete(item.id);reportNoteRevisions.delete(item.id);reportNoteListings.delete(item.id)}});label.append(note);row.append(label);
    if(reportDraftStale(reportNoteRevisions,item.id,item.revision)){const warning=document.createElement('span');warning.className='admin-form-note';warning.textContent=`Обращение изменилось с версии ${reportNoteRevisions.get(item.id)} до версии ${item.revision}, пока эта заметка была черновиком. Проверьте заметку и историю перед решением.`;row.append(warning)}
    if(item.revision<100){
     let outcomeSelect=null;if(item.status!=='closed'){const outcomeLabel=document.createElement('label');outcomeLabel.textContent='Виртуальный итог при закрытии (необязательно)';outcomeSelect=document.createElement('select');for(const [value,text] of [['','Не указан'],['confirmed','Нарушение подтверждено'],['not_confirmed','Нарушение не подтвердилось']]){const option=document.createElement('option');option.value=value;option.textContent=text;outcomeSelect.append(option)}outcomeSelect.value=reportOutcomes.get(item.id)||'';outcomeSelect.disabled=sponsorRemoving;outcomeSelect.addEventListener('change',()=>{if(outcomeSelect.value){if(!reportOutcomes.has(item.id))reportOutcomeRevisions.set(item.id,item.revision);reportOutcomes.set(item.id,outcomeSelect.value);reportOutcomeListings.set(item.id,item.listing_id)}else{reportOutcomes.delete(item.id);reportOutcomeRevisions.delete(item.id);reportOutcomeListings.delete(item.id)}});outcomeLabel.append(outcomeSelect);row.append(outcomeLabel);
      if(reportDraftStale(reportOutcomeRevisions,item.id,item.revision)){const warning=document.createElement('span');warning.textContent='Обращение изменилось после выбора итога. Проверьте историю и выбор перед закрытием.';row.append(warning)}
     }
     for(const [status,name] of Object.entries(reportStatuses)){if(status===item.status)continue;const button=document.createElement('button');button.type='button';button.disabled=sponsorRemoving;button.textContent=name;button.addEventListener('click',()=>updateReport(item,status,note.value,status==='closed'?(outcomeSelect?.value||''):null,button));actions.append(button)}
    }
   }
   const viewAppeals=document.createElement('button');viewAppeals.type='button';viewAppeals.textContent='Запросы по обращению';viewAppeals.addEventListener('click',()=>openAppealsForReport(item,viewAppeals));actions.append(viewAppeals);
   if(!item.listing_removed){const createAppeal=document.createElement('button');createAppeal.type='button';createAppeal.textContent='Создать запрос на пересмотр';createAppeal.addEventListener('click',()=>openAppealForm(item));actions.append(createAppeal)}
   if(!item.listing_removed){const listingAction=document.createElement('button');listingAction.type='button';listingAction.textContent='Открыть объявление';listingAction.addEventListener('click',()=>openReportListingActions(item,listingAction));actions.append(listingAction)}
   if(!item.listing_removed){
    for(const [kind,label] of [['history','История объявления'],['versions','Версии текста объявления']]){const link=document.createElement('button');link.type='button';link.textContent=label;link.addEventListener('click',()=>openReportListingDetails(item,kind,link));actions.append(link)}
   }
   const button=document.createElement('button');button.type='button';button.textContent='История обращения';button.addEventListener('click',async()=>{const generation=authGeneration,version=reportVersion;button.disabled=true;try{const data=await request(`/admin-api/sponsor-reports/${item.id}/history`);if(generation!==authGeneration||version!==reportVersion)return;history.replaceChildren();for(const event of data.events){const line=document.createElement('p');line.textContent=`${reportStatuses[event.status]||event.status} · версия ${event.revision}${event.status==='closed'?' · итог: '+(reportOutcomeLabels[event.outcome]||'не указан'):''} · ${event.actor} · ${event.created_at}${event.note?' · '+event.note:''}`;history.append(line)}}catch(error){if(generation===authGeneration&&version===reportVersion){reportMessage.textContent='Не удалось загрузить историю.';handleFailure(error)}}finally{button.disabled=false}});actions.append(button);row.append(actions,history);reportList.append(row);
  }
 }
 function showSpecificSponsor(id){
  sponsorListingScope=id;sponsorSearch.value='';sponsorStatusFilter.value='all';sponsorCategoryFilter.value='all';sponsorReportFilter.value='all';sponsorScope.textContent=`Только объявление №${id}`;sponsorScopeClear.hidden=false;renderSponsors();sponsorList.scrollIntoView({behavior:'smooth',block:'start'});
 }
 async function openReportListingActions(report,button){
  const generation=authGeneration,version=reportVersion;button.disabled=true;
  try{const loaded=await loadSponsors();if(!loaded||generation!==authGeneration||version!==reportVersion)return;const listing=sponsorRows.find(item=>item.id===report.listing_id);
   if(!listing){reportMessage.textContent='Объявление больше недоступно. Обновите список обращений.';return}
   showSpecificSponsor(listing.id);
  }finally{button.disabled=false}
 }
 async function openReportListingDetails(report,kind,button){
  const generation=authGeneration,version=reportVersion;button.disabled=true;
  try{
   const loaded=await loadSponsors();if(!loaded||generation!==authGeneration||version!==reportVersion)return;
   const listing=sponsorRows.find(item=>item.id===report.listing_id);
   if(!listing){reportMessage.textContent='Объявление больше недоступно. Обновите список обращений.';return}
   if(kind==='history')openSponsorHistory(listing);else openSponsorVersions(listing);
  }finally{button.disabled=false}
 }
 async function reportPost(path,action,body){const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);await request(path,{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});if(pendingActions.get(action)===saved)pendingActions.delete(action)}
 reportForm.addEventListener('submit',async e=>{e.preventDefault();if(reportBusy||!reportListing)return;const generation=authGeneration,epoch=reportEpoch,item=reportListing,body={listing_id:item.id,listing_revision:item.revision,category:reportForm.elements.namedItem('category').value,description:reportForm.elements.namedItem('description').value.trim()},action=`report-create:${item.id}`;closeReportPreview();reportBusy=true;markSponsorOverviewStale();setReportFormBusy(true);
  try{await reportPost('/admin-api/sponsor-reports',action,body);if(generation!==authGeneration||epoch!==reportEpoch)return;markSponsorOverviewStale();reportListing=null;reportForm.reset();reportForm.hidden=true;reportSelected.textContent='';await loadReports()}
  catch(error){if(generation!==authGeneration||epoch!==reportEpoch)return;if(error.status===409){pendingActions.delete(action);reportMessage.textContent='Объявление изменилось. Проверьте актуальную версию в форме; черновик сохранён.'}else{reportMessage.textContent='Не удалось сохранить обращение. Проверьте данные и лимит.';handleFailure(error)}}finally{if(generation===authGeneration&&epoch===reportEpoch){markSponsorOverviewStale();reportBusy=false;setReportFormBusy(false)}}
 });
 async function updateReport(item,status,note,outcome,button){if(reportBusy)return;const warning=(note&&reportDraftStale(reportNoteRevisions,item.id,item.revision))||(outcome&&reportDraftStale(reportOutcomeRevisions,item.id,item.revision))?' Черновик заметки или итога относится к прежней версии: проверьте историю.':'';if(!confirm(`Изменить статус обращения №${item.id}: «${reportStatuses[item.status]}» → «${reportStatuses[status]}»?${status==='closed'?' Виртуальный итог: '+(reportOutcomeLabels[outcome]||'не указан')+'.':''} Это виртуальная запись: уведомления не отправляются, решение по объявлению не меняется.${warning}`))return;const generation=authGeneration,epoch=reportEpoch,body={report_id:item.id,expected_revision:item.revision,status,note:note.trim(),outcome:outcome||null},action=`report-status:${item.id}`;reportBusy=true;markSponsorOverviewStale();button.disabled=true;
  try{await reportPost('/admin-api/sponsor-report-status',action,body);if(generation!==authGeneration||epoch!==reportEpoch)return;markSponsorOverviewStale();clearSavedReportNote(reportNotes,item.id,note);if(!reportNotes.has(item.id)){reportNoteRevisions.delete(item.id);reportNoteListings.delete(item.id)}if(status==='closed'&&(reportOutcomes.get(item.id)||'')===(outcome||'')){reportOutcomes.delete(item.id);reportOutcomeRevisions.delete(item.id);reportOutcomeListings.delete(item.id)}await loadReports()}
  catch(error){if(generation!==authGeneration||epoch!==reportEpoch)return;if(error.status===409){pendingActions.delete(action);reportMessage.textContent='Обращение изменилось. Загрузите список заново.'}else{reportMessage.textContent='Не удалось изменить статус. Проверьте состояние объявления и лимит истории.';handleFailure(error)}}finally{if(generation===authGeneration&&epoch===reportEpoch){markSponsorOverviewStale();reportBusy=false;button.disabled=false}}
 }
 function resetAppealFeed(){appealFeedVersion++;appealFeedCursor=null;appealFeedApplied=null;appealFeedIds.clear();appealFeedListing.value='';appealFeedReport.value='';appealFeedAppeal.value='';appealFeedStatus.value='all';appealFeedList.replaceChildren();appealFeedMessage.textContent='';appealFeedMore.hidden=true;appealFeedMore.disabled=false;appealFeedLoad.disabled=false;appealFeed.open=false}
 async function loadAppealFeed(reset){
  let listingId=null,reportId=null,appealId=null;if(reset){try{listingId=parseSponsorFeedListingId(appealFeedListing.value);reportId=parseSponsorFeedListingId(appealFeedReport.value);appealId=parseSponsorFeedListingId(appealFeedAppeal.value)}catch{appealFeedMessage.textContent='Введите корректные номера.';return}}
  const before=reset?null:appealFeedCursor,generation=authGeneration,epoch=appealEpoch,version=++appealFeedVersion;if(!reset&&!before)return;
  if(reset){appealFeedApplied={listingId,reportId,appealId,status:appealFeedStatus.value};appealFeedCursor=null;appealFeedIds.clear();appealFeedList.replaceChildren();appealFeedMore.hidden=true}
  const query=new URLSearchParams();if(before)query.set('before',String(before));if(appealFeedApplied?.listingId)query.set('listing_id',String(appealFeedApplied.listingId));if(appealFeedApplied?.reportId)query.set('report_id',String(appealFeedApplied.reportId));if(appealFeedApplied?.appealId)query.set('appeal_id',String(appealFeedApplied.appealId));if(appealFeedApplied?.status&&appealFeedApplied.status!=='all')query.set('status',appealFeedApplied.status);
  appealFeedLoad.disabled=true;appealFeedMore.disabled=true;appealFeedMessage.textContent='Загрузка…';
  try{const data=await request(`/admin-api/sponsor-appeal-feed${query.size?`?${query}`:''}`);if(generation!==authGeneration||epoch!==appealEpoch||version!==appealFeedVersion)return;
   if(reset&&!data.events.length)addRow(appealFeedList,'Записей по выбранным условиям нет','');
   for(const event of data.events){appealFeedIds.add(event.appeal_id);const row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),button=document.createElement('button'),date=new Date(event.created_at);row.className='admin-row admin-row-actions';
    title.textContent=`Запрос №${event.appeal_id} · обращение №${event.report_id} · объявление №${event.listing_id}${event.listing_removed?' · удалено':''}`;meta.textContent=`${event.revision===1?'Создан':reportStatuses[event.status]||event.status} · версия ${event.revision} · ${event.actor} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}`;info.append(title,meta);button.type='button';button.className='admin-inline-action';button.dataset.appealFeedId=String(event.appeal_id);button.textContent='Открыть запрос';row.append(info,button);appealFeedList.append(row)}
   appealFeedCursor=data.next_before;appealFeedMore.hidden=!appealFeedCursor;appealFeedMessage.textContent=`Применено: ${appealFeedApplied.listingId?'объявление №'+appealFeedApplied.listingId:'все объявления'} · ${appealFeedApplied.reportId?'обращение №'+appealFeedApplied.reportId:'все обращения'} · ${appealFeedApplied.appealId?'запрос №'+appealFeedApplied.appealId:'все запросы'} · ${appealFeedApplied.status==='all'?'все статусы':reportStatuses[appealFeedApplied.status]}. Для новых условий загрузите журнал заново.`;
  }catch(error){if(generation!==authGeneration||epoch!==appealEpoch||version!==appealFeedVersion)return;appealFeedMessage.textContent='Не удалось загрузить журнал.';handleFailure(error)}finally{if(generation===authGeneration&&epoch===appealEpoch&&version===appealFeedVersion){appealFeedLoad.disabled=false;appealFeedMore.disabled=false}}
 }
 appealFeedLoad.addEventListener('click',()=>loadAppealFeed(true));appealFeedMore.addEventListener('click',()=>loadAppealFeed(false));
 appealFeedList.addEventListener('click',async e=>{const button=e.target.closest('[data-appeal-feed-id]');if(!button)return;const id=Number(button.dataset.appealFeedId);if(!appealFeedIds.has(id))return;const generation=authGeneration,epoch=appealEpoch,version=appealFeedVersion;button.disabled=true;
  try{const loaded=await loadAppeals();if(!loaded||generation!==authGeneration||epoch!==appealEpoch||version!==appealFeedVersion)return;if(!appealRows.some(item=>item.id===id)){appealFeedMessage.textContent='Запрос не найден. Обновите журнал.';return}
   appealReportScope=null;appealSpecificId=id;appealSearch.value='';appealStatusFilter.value='all';appealOutcomeFilter.value='all';appealPartyFilter.value='all';appealListingFilter.value='all';appealSort.value='newest';appealScope.textContent=`Только запрос №${id}`;appealScopeClear.hidden=false;renderAppeals();appealList.scrollIntoView({behavior:'smooth',block:'start'});
  }finally{button.disabled=false}
 });
 function setAppealFormBusy(busy){for(const control of appealForm.elements)control.disabled=busy}
 function resetAppeals(){appealEpoch++;appealVersion++;resetAppealFeed();appealReport=null;appealReportScope=null;appealSpecificId=null;appealScope.textContent='';appealScopeClear.hidden=true;appealRows=[];appealBusy=false;appealNotes.clear();appealNoteRevisions.clear();appealNoteListings.clear();appealOutcomes.clear();appealOutcomeRevisions.clear();appealOutcomeListings.clear();appealForm.reset();appealForm.hidden=true;appealSelected.textContent='';appealList.replaceChildren();appealTools.hidden=true;appealSearch.value='';appealStatusFilter.value='all';appealOutcomeFilter.value='all';appealPartyFilter.value='all';appealListingFilter.value='all';appealSort.value='newest';appealCount.textContent='';appealOutcomeCount.textContent='';appealLoadedTime=null;appealLoadedAt.textContent='';appealMessage.textContent='';appealLoad.disabled=false;setAppealFormBusy(false);for(const key of pendingActions.keys())if(key.startsWith('appeal-'))pendingActions.delete(key)}
 function invalidateRemovedListingAppeals(listingId){
  appealEpoch++;appealVersion++;resetAppealFeed();
  const affectedAppeals=new Set(appealRows.filter(item=>item.listing_id===listingId).map(item=>item.id));
  for(const [id,owner] of appealNoteListings)if(owner===listingId)affectedAppeals.add(id);
  for(const [id,owner] of appealOutcomeListings)if(owner===listingId)affectedAppeals.add(id);
  for(const id of affectedAppeals)pendingActions.delete(`appeal-status:${id}`);
  for(const item of appealRows)if(item.listing_id===listingId)pendingActions.delete(`appeal-create:${item.report_id}`);
  if(appealReport?.listingId===listingId)pendingActions.delete(`appeal-create:${appealReport.id}`);
  discardListingReportDrafts(appealNotes,appealNoteRevisions,appealNoteListings,listingId);discardListingReportDrafts(appealOutcomes,appealOutcomeRevisions,appealOutcomeListings,listingId);
  if(appealReport?.listingId===listingId){appealReport=null;appealForm.reset();appealForm.hidden=true;appealSelected.textContent=''}
  appealRows=[];appealList.replaceChildren();appealTools.hidden=true;appealReportScope=null;appealSpecificId=null;appealScope.textContent='';appealScopeClear.hidden=true;appealCount.textContent='';appealOutcomeCount.textContent='';appealLoadedTime=null;appealLoadedAt.textContent='';appealLoad.disabled=false;appealMessage.textContent='Объявление удалено. Загрузите запросы заново; черновики по другим объявлениям сохранены.';
 }
 function openAppealForm(item){
  if(appealBusy||sponsorRemoving){appealMessage.textContent='Дождитесь завершения сохранения.';return}
  const hasDraft=appealFormHasDraft();
  if(hasDraft&&appealReport?.id===item.id&&appealReport.revision===item.revision){appealForm.scrollIntoView({behavior:'smooth',block:'center'});return}
  if(hasDraft&&appealReport?.id===item.id&&appealReport.revision!==item.revision){if(!confirm(`Обращение изменилось. Привязать черновик к версии ${item.revision}? Проверьте обращение и содержание запроса.`))return;appealReport={id:item.id,revision:item.revision,listingId:item.listing_id};appealSelected.textContent=`Обращение №${item.id} · версия ${item.revision} · объявление №${item.listing_id}`;appealMessage.textContent='Версия обновлена в черновике. Запрос ещё не сохранён.';appealForm.scrollIntoView({behavior:'smooth',block:'center'});return}
  if(hasDraft&&!confirm('Заменить несохранённый черновик запроса на пересмотр?'))return;
  appealReport={id:item.id,revision:item.revision,listingId:item.listing_id};appealForm.reset();appealSelected.textContent=`Обращение №${item.id} · версия ${item.revision} · объявление №${item.listing_id}`;appealForm.hidden=false;appealForm.scrollIntoView({behavior:'smooth',block:'center'});
 }
 document.querySelector('#admin-appeal-cancel').addEventListener('click',()=>{if(appealBusy||sponsorRemoving)return;if(appealFormHasDraft()&&!confirm('Отменить несохранённый запрос на пересмотр?'))return;appealReport=null;appealForm.reset();appealForm.hidden=true;appealSelected.textContent=''});
 async function loadAppeals(){
  const generation=authGeneration,epoch=appealEpoch,version=++appealVersion;appealLoad.disabled=true;appealMessage.textContent='Загрузка…';
  try{const data=await request('/admin-api/sponsor-appeals');if(generation!==authGeneration||epoch!==appealEpoch||version!==appealVersion)return;appealRows=data.appeals;appealLoadedTime=new Date();appealLoadedAt.textContent=snapshotLoadedLabel(appealLoadedTime);const ids=new Set(appealRows.filter(item=>!item.listing_removed).map(item=>item.id));for(const id of appealNotes.keys())if(!ids.has(id)){appealNotes.delete(id);appealNoteRevisions.delete(id);appealNoteListings.delete(id)}for(const id of appealOutcomes.keys())if(!ids.has(id)){appealOutcomes.delete(id);appealOutcomeRevisions.delete(id);appealOutcomeListings.delete(id)}appealTools.hidden=false;renderAppeals();appealMessage.textContent=`Запросов: ${appealRows.length} из 200 · доступно: ${200-appealRows.length}. Данные на момент загрузки.`;return true}
  catch(error){if(generation!==authGeneration||epoch!==appealEpoch||version!==appealVersion)return;appealMessage.textContent='Не удалось загрузить запросы.';if(appealLoadedTime)appealLoadedAt.textContent=snapshotLoadedLabel(appealLoadedTime,true);handleFailure(error)}finally{if(generation===authGeneration&&epoch===appealEpoch&&version===appealVersion)appealLoad.disabled=false}
 }
 function setAppealScope(id){appealReportScope=id;appealSpecificId=null;appealSearch.value='';appealStatusFilter.value='all';appealOutcomeFilter.value='all';appealPartyFilter.value='all';appealListingFilter.value='all';appealSort.value='newest';appealScope.textContent=`Только обращение №${id}`;appealScopeClear.hidden=false}
 async function openAppealsForReport(report,button){
  const generation=authGeneration,epoch=appealEpoch;button.disabled=true;
  try{const loaded=await loadAppeals();if(!loaded||generation!==authGeneration||epoch!==appealEpoch)return;setAppealScope(report.id);renderAppeals();document.querySelector('#admin-appeals').scrollIntoView({behavior:'smooth',block:'start'})}finally{button.disabled=false}
 }
 appealScopeClear.addEventListener('click',()=>{appealReportScope=null;appealSpecificId=null;appealScope.textContent='';appealScopeClear.hidden=true;renderAppeals()});
 appealLoad.addEventListener('click',loadAppeals);
 for(const input of [appealSearch,appealStatusFilter,appealOutcomeFilter,appealPartyFilter,appealListingFilter,appealSort])input.addEventListener(input===appealSearch?'input':'change',renderAppeals);
 function renderAppeals(){
  appealList.replaceChildren();const shown=sortSponsorReports(filterSponsorAppeals(appealRows,appealSearch.value,appealStatusFilter.value,appealPartyFilter.value,appealListingFilter.value,appealReportScope,appealSpecificId,appealOutcomeFilter.value),appealSort.value),counts=sponsorAppealCounts(appealRows);
  appealCount.textContent=`Показано: ${shown.length} из ${appealRows.length} · по существующим объявлениям: новых ${counts.new}, на рассмотрении ${counts.reviewing}, закрытых ${counts.closed} · по удалённым: ${counts.removed}`;
  const outcomes=closedOutcomeCounts(shown,'upheld','changed');appealOutcomeCount.textContent=`Среди показанных закрытых запросов: решение сохранено ${outcomes.first} · изменено ${outcomes.second} · без отметки ${outcomes.unspecified}. Только виртуальные данные при последней загрузке.`;
  if(!shown.length){addRow(appealList,appealRows.length?'По выбранным условиям запросов нет':'Запросов пока нет','Только виртуальные примеры.');return}
  for(const item of shown){
   const row=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),description=document.createElement('p'),context=document.createElement('span'),actions=document.createElement('div'),history=document.createElement('div');row.className='admin-row';actions.className='admin-sponsor-actions';
   title.textContent=`Запрос №${item.id} · обращение №${item.report_id} · объявление №${item.listing_id}${item.listing_removed?' · удалено':''}`;
   meta.textContent=`Условная сторона: ${item.party==='complainant'?'заявитель':'автор'} · ${reportStatuses[item.status]||item.status} · версия запроса ${item.revision} · событий ${item.revision} из 100`;
   description.textContent=item.listing_removed?'Текст очищен при удалении объявления. Изменение статуса недоступно.':item.description;
   context.textContent=item.listing_removed?'Объявление удалено.':`Обращение при создании: версия ${item.report_revision}; при загрузке: версия ${item.current_report_revision}, статус «${reportStatuses[item.current_report_status]||item.current_report_status}». ${item.current_report_revision!==item.report_revision?'Обращение изменилось после создания запроса. Проверьте его историю. ':'Обращение могло измениться после загрузки. '}Это справочные виртуальные данные.`;
   const time=document.createElement('span'),formatTime=value=>{const date=new Date(value);return Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')};time.className='admin-form-note';time.textContent=`Создано: ${formatTime(item.created_at)} · обновлено: ${formatTime(item.updated_at)} · время устройства, не срок рассмотрения`;row.append(title,meta,description,context,time);
   if(item.status==='closed'){const outcome=document.createElement('span');outcome.className='admin-form-note';outcome.textContent=`Виртуальный итог: ${appealOutcomeLabels[item.outcome]||'не указан'}. Он не меняет обращение или объявление.`;row.append(outcome)}
   if((item.status==='closed'||item.revision>=100)&&appealOutcomes.has(item.id)){const draft=document.createElement('span'),discard=document.createElement('button');draft.className='admin-form-note';draft.textContent=`Несохранённый выбор итога: ${appealOutcomeLabels[appealOutcomes.get(item.id)]}. Его нельзя применить к текущему статусу без нового изменения.`;discard.type='button';discard.textContent='Очистить несохранённый выбор';discard.addEventListener('click',()=>{appealOutcomes.delete(item.id);appealOutcomeRevisions.delete(item.id);appealOutcomeListings.delete(item.id);renderAppeals()});row.append(draft);actions.append(discard)}
   if(!item.listing_removed&&(item.revision<100||appealNotes.get(item.id))){
    const label=document.createElement('label'),note=document.createElement('textarea');label.textContent=item.revision>=100?'Лимит истории достигнут; несохранённую заметку можно скопировать':'Внутренняя заметка к смене статуса (необязательно)';note.maxLength=500;note.rows=2;note.value=appealNotes.get(item.id)||'';note.readOnly=item.revision>=100;note.disabled=sponsorRemoving;note.addEventListener('input',()=>{if(!appealNotes.get(item.id))appealNoteRevisions.set(item.id,item.revision);if(note.value){appealNotes.set(item.id,note.value);appealNoteListings.set(item.id,item.listing_id)}else{appealNotes.delete(item.id);appealNoteRevisions.delete(item.id);appealNoteListings.delete(item.id)}});label.append(note);row.append(label);
    if(reportDraftStale(appealNoteRevisions,item.id,item.revision)){const warning=document.createElement('span');warning.textContent='Запрос изменился после начала заметки. Проверьте актуальную историю и текст перед решением.';row.append(warning)}
    if(item.revision<100){
     let outcomeSelect=null;if(item.status!=='closed'){const outcomeLabel=document.createElement('label');outcomeLabel.textContent='Виртуальный итог при закрытии (необязательно)';outcomeSelect=document.createElement('select');for(const [value,text] of [['','Не указан'],['upheld','Прежнее решение сохранено'],['changed','Решение изменено']]){const option=document.createElement('option');option.value=value;option.textContent=text;outcomeSelect.append(option)}outcomeSelect.value=appealOutcomes.get(item.id)||'';outcomeSelect.disabled=sponsorRemoving;outcomeSelect.addEventListener('change',()=>{if(outcomeSelect.value){if(!appealOutcomes.has(item.id))appealOutcomeRevisions.set(item.id,item.revision);appealOutcomes.set(item.id,outcomeSelect.value);appealOutcomeListings.set(item.id,item.listing_id)}else{appealOutcomes.delete(item.id);appealOutcomeRevisions.delete(item.id);appealOutcomeListings.delete(item.id)}});outcomeLabel.append(outcomeSelect);row.append(outcomeLabel);
      if(reportDraftStale(appealOutcomeRevisions,item.id,item.revision)){const warning=document.createElement('span');warning.textContent='Запрос изменился после выбора итога. Проверьте историю и выбор перед закрытием.';row.append(warning)}
     }
     for(const [status,name] of Object.entries(reportStatuses)){if(status===item.status)continue;const button=document.createElement('button');button.type='button';button.disabled=sponsorRemoving;button.textContent=name;button.addEventListener('click',()=>updateAppeal(item,status,note.value,status==='closed'?(outcomeSelect?.value||''):null,button));actions.append(button)}
    }
   }
   const viewReport=document.createElement('button');viewReport.type='button';viewReport.textContent='Открыть обращение';viewReport.addEventListener('click',()=>openReportFromAppeal(item,viewReport));actions.append(viewReport);
   const button=document.createElement('button');button.type='button';button.textContent='История запроса';button.addEventListener('click',async()=>{const generation=authGeneration,epoch=appealEpoch,version=appealVersion;button.disabled=true;try{const data=await request(`/admin-api/sponsor-appeals/${item.id}/history`);if(generation!==authGeneration||epoch!==appealEpoch||version!==appealVersion)return;history.replaceChildren();for(const event of data.events){const line=document.createElement('p'),date=new Date(event.created_at);line.textContent=`${reportStatuses[event.status]||event.status} · версия ${event.revision}${event.status==='closed'?' · итог: '+(appealOutcomeLabels[event.outcome]||'не указан'):''} · ${event.actor} · ${Number.isNaN(date.getTime())?'дата недоступна':date.toLocaleString('ru-RU')}${event.note?' · '+event.note:''}`;history.append(line)}}catch(error){if(generation===authGeneration&&epoch===appealEpoch&&version===appealVersion){appealMessage.textContent='Не удалось загрузить историю.';handleFailure(error)}}finally{button.disabled=false}});actions.append(button);row.append(actions,history);appealList.append(row);
  }
 }
 function showSpecificReport(id){
  reportListingId=null;reportSpecificId=id;reportSearch.value='';reportStatusFilter.value='all';reportOutcomeFilter.value='all';reportListingFilter.value='all';reportCategoryFilter.value='all';reportAppealFilter.value='all';reportSort.value='newest';reportListingScope.textContent=`Только обращение №${id}`;reportListingClear.hidden=false;renderReports();document.querySelector('#admin-reports').scrollIntoView({behavior:'smooth',block:'start'});
 }
 async function openReportFromAppeal(appeal,button){
  const generation=authGeneration,epoch=appealEpoch,version=appealVersion;button.disabled=true;
  try{const loaded=await loadReports();if(!loaded||generation!==authGeneration||epoch!==appealEpoch||version!==appealVersion)return;if(!reportRows.some(item=>item.id===appeal.report_id)){appealMessage.textContent='Связанное обращение не найдено. Обновите запросы.';return}
   showSpecificReport(appeal.report_id);
  }finally{button.disabled=false}
 }
 appealForm.addEventListener('submit',async e=>{e.preventDefault();if(appealBusy||sponsorRemoving||!appealReport)return;const generation=authGeneration,epoch=appealEpoch,item=appealReport,body={report_id:item.id,report_revision:item.revision,party:appealForm.elements.namedItem('party').value,description:appealForm.elements.namedItem('description').value.trim()},action=`appeal-create:${item.id}`;appealBusy=true;markReportAppealCountsStale();setAppealFormBusy(true);
  try{await reportPost('/admin-api/sponsor-appeals',action,body);if(generation!==authGeneration||epoch!==appealEpoch)return;appealReport=null;appealForm.reset();appealForm.hidden=true;appealSelected.textContent='';setAppealScope(item.id);await loadAppeals()}
  catch(error){if(generation!==authGeneration||epoch!==appealEpoch)return;if(error.status===409){pendingActions.delete(action);appealMessage.textContent='Обращение изменилось. Загрузите обращения заново и выберите его, чтобы проверить новую версию; черновик сохранён.'}else{appealMessage.textContent='Не удалось сохранить запрос. Проверьте данные и лимит.';handleFailure(error)}}finally{if(generation===authGeneration&&epoch===appealEpoch){markReportAppealCountsStale();appealBusy=false;setAppealFormBusy(false)}}
 });
 async function updateAppeal(item,status,note,outcome,button){
  if(appealBusy||sponsorRemoving)return;const warning=(note&&reportDraftStale(appealNoteRevisions,item.id,item.revision))||(outcome&&reportDraftStale(appealOutcomeRevisions,item.id,item.revision))?' Черновик заметки или итога относится к прежней версии: проверьте историю.':'';
  if(!confirm(`Изменить статус виртуального запроса №${item.id} на «${reportStatuses[status]}»?${status==='closed'?' Виртуальный итог: '+(appealOutcomeLabels[outcome]||'не указан')+'.':''} Статус обращения и объявления не меняется, уведомления не отправляются.${warning}`))return;
  const generation=authGeneration,epoch=appealEpoch,body={appeal_id:item.id,expected_revision:item.revision,status,note:note.trim(),outcome:outcome||null},action=`appeal-status:${item.id}`;appealBusy=true;markReportAppealCountsStale();button.disabled=true;
  try{await reportPost('/admin-api/sponsor-appeal-status',action,body);if(generation!==authGeneration||epoch!==appealEpoch)return;clearSavedReportNote(appealNotes,item.id,note);if(!appealNotes.has(item.id)){appealNoteRevisions.delete(item.id);appealNoteListings.delete(item.id)}if(status==='closed'&&(appealOutcomes.get(item.id)||'')===(outcome||'')){appealOutcomes.delete(item.id);appealOutcomeRevisions.delete(item.id);appealOutcomeListings.delete(item.id)}await loadAppeals()}
  catch(error){if(generation!==authGeneration||epoch!==appealEpoch)return;if(error.status===409){pendingActions.delete(action);appealMessage.textContent='Запрос изменился. Загрузите список заново и проверьте заметку.'}else{appealMessage.textContent='Не удалось изменить статус. Проверьте состояние и лимит истории.';handleFailure(error)}}finally{if(generation===authGeneration&&epoch===appealEpoch){markReportAppealCountsStale();appealBusy=false;button.disabled=false}}
 }
 function clearAdminData(){
  resetAppeals();resetReports();resetSponsorFeed();closeSponsorLevel();closeSponsorLink();resetSponsorRemovals();closeSponsorHistory();closeSponsorVersions();sponsorVersion++;sponsorApprovalChecking=false;sponsorRemoving=false;sponsorOverview.hidden=true;sponsorOverviewStale=false;sponsorOverviewState.textContent='';sponsorRows=[];clearSponsorScope();sponsorNotes.clear();sponsorNoteRevisions.clear();sponsorPending=null;sponsorList.replaceChildren();sponsorList.hidden=true;sponsorTools.hidden=true;sponsorShowcase.hidden=true;sponsorShowcase.open=false;showcaseSearch.value='';showcaseCategory.value='all';showcaseCount.textContent='';showcaseList.replaceChildren();sponsorSearch.value='';sponsorStatusFilter.value='all';sponsorCategoryFilter.value='all';sponsorReportFilter.value='all';sponsorCount.textContent='';sponsorMessage.textContent='';resetSponsorForm();sponsorSetBusy(false);sponsorLoad.disabled=false;
  authGeneration++;csrf=null;summary=null;pendingProduct=null;pendingAssignment=null;pendingNetwork=null;pendingInvite=null;pendingActions.clear();
  resetInvitePreview();networkSelect.disabled=false;inviterSearch.disabled=false;inviteForm.elements.namedItem('parent').disabled=false;inviteForm.elements.namedItem('name').disabled=false;participantLoad++;detailVersion++;slotsVersion++;historyVersion++;auditVersion++;resetLevelSummary();resetActivationProducts();resetOwnerPath();resetOutside();outsideLoad.disabled=true;resetOwnerPlans();historyCursor=null;auditCursor=null;detailPerson=null;detailNameRevision=null;participantRename.disabled=true;shownSlots=[];
  adminParticipants=[];adminCollapsed.clear();adminQuery='';adminTreeNetwork=null;adminSearch.value='';inviterSearch.value='';document.querySelector('#admin-inviter-count').textContent='';document.querySelector('#admin-tree-count').textContent='';
  networkSelect.replaceChildren();networkList.replaceChildren();productList.replaceChildren();assignmentList.replaceChildren();participantList.replaceChildren();coverageNetwork.replaceChildren();coverageList.replaceChildren();coverageAll.replaceChildren();coverageCount.textContent='';coverageShown.textContent='';coverageFilter.value='all';productSearch.value='';productMaterialFilter.value='all';productAssignmentFilter.value='all';productPublicationFilter.value='all';productCount.textContent='';
  document.querySelector('#admin-detail-history').replaceChildren();document.querySelector('#admin-detail-slots').replaceChildren();document.querySelector('#admin-detail-products').replaceChildren();document.querySelector('#admin-detail-name').textContent='';
  document.querySelector('#admin-detail-status').textContent='';document.querySelector('#admin-detail-balance').textContent='';document.querySelector('#admin-detail-pending').textContent='';document.querySelector('#admin-detail-levels').textContent='';document.querySelector('#admin-detail-next').textContent='';document.querySelector('#admin-slot-detail').textContent='';detail.hidden=true;historyMore.hidden=true;historyFilter.value='';
  auditList.hidden=true;auditList.replaceChildren();auditMore.hidden=true;closeDraft();networkForm.reset();inviteForm.reset();inviteForm.elements.namedItem('parent').replaceChildren();inviteForm.querySelector('button').disabled=true;assignmentForm.reset();assignmentForm.elements.namedItem('network').replaceChildren();assignmentForm.elements.namedItem('product').replaceChildren();document.querySelector('#admin-slot-person').hidden=true;delete document.querySelector('#admin-slot-person').dataset.participant;form.elements.namedItem('password').value='';resetProductForm();resetImport();
 }
 async function restore(){
  if(location.protocol!=='https:'){message.textContent='Для кабинета администратора требуется HTTPS.';form.querySelector('button').disabled=true;return}
  try{const session=await request('/admin-api/session');ready=true;csrf=session.csrf;await showSummary()}
  catch(error){csrf=null;login.hidden=false;content.hidden=true;ready=error.status===401;if(!ready)message.textContent='Сервер администратора не подключён или недоступен.'}
  finally{form.querySelector('button').disabled=!ready}
 }
 form.addEventListener('submit',async e=>{
  e.preventDefault();if(!ready)return;message.textContent='Выполняется вход…';const button=form.querySelector('button');button.disabled=true;
  try{const session=await request('/admin-api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({label:form.elements.namedItem('label').value.trim(),password:form.elements.namedItem('password').value})});csrf=session.csrf;form.elements.namedItem('password').value='';await showSummary();message.textContent='';}
  catch(error){csrf=null;form.elements.namedItem('password').value='';message.textContent=error.status===401?'Не удалось войти. Проверьте данные или попробуйте позже.':error.status===429?'Слишком много попыток. Попробуйте позже.':'Сервер администратора не подключён или недоступен.'}
  finally{button.disabled=!ready}
 });
 function hasUnsavedAdminChanges(){
  const sponsorNew=sponsorNewHasDraft();
  const reportDraft=reportFormHasDraft();
  const appealDraft=appealFormHasDraft();
  return sponsorDirty()||ownerDirty()||(draftProductId!==null&&draftBody.value!==draftOriginal)||hasModerationDraft({notes:[sponsorNotes.values(),reportNotes.values(),appealNotes.values()],outcomes:[reportOutcomes,appealOutcomes],forms:[sponsorNew,reportDraft,appealDraft]});
 }
 document.querySelector('#admin-logout').addEventListener('click',async()=>{
  if(sponsorSaving||sponsorLinkSaving||reportBusy||appealBusy||sponsorRemoving){message.textContent='Дождитесь завершения сохранения или удаления.';return}
  if(hasUnsavedAdminChanges()&&!confirm('Есть несохранённые изменения. Выйти без сохранения?'))return;
  try{await request('/admin-api/logout',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||''},body:'{}'});clearAdminData();content.hidden=true;login.hidden=false;message.textContent='Вы вышли из кабинета.'}
  catch(error){if(error.status===401){clearAdminData();content.hidden=true;login.hidden=false;message.textContent='Сессия уже завершена.'}else message.textContent='Не удалось выйти. Проверьте соединение и повторите.'}
 });
 async function loadParticipants(){
  const selected=networkSelect.value,version=++participantLoad,parentSelect=inviteForm.elements.namedItem('parent'),button=inviteForm.querySelector('button');
  resetInvitePreview();button.disabled=true;setOptions(parentSelect,[],'Сначала выберите матрицу');participantList.replaceChildren();
  if(!selected){adminParticipants=[];document.querySelector('#admin-tree-count').textContent='';addRow(participantList,'Выберите матрицу','Здесь появится дерево участников.');return}
  addRow(participantList,'Загрузка…','');
  try{
   const data=await request(`/admin-api/networks/${encodeURIComponent(selected)}/participants`);
   if(version!==participantLoad||networkSelect.value!==selected)return;
   adminParticipants=data.participants;
   if(adminTreeNetwork!==selected){
    adminTreeNetwork=selected;adminCollapsed.clear();const depths=new Map();
    for(const p of adminParticipants){const depth=p.parent_id===null?0:(depths.get(p.parent_id)??-1)+1;depths.set(p.id,depth);if(depth>=2 && p.direct_count>0)adminCollapsed.add(p.id)}
   }
   renderAdminTree();renderInviters();
   if(detailPerson!==null && data.participants.some(p=>p.id===detailPerson))await loadParticipantDetail();
  }catch(error){if(version!==participantLoad)return;participantList.replaceChildren();addRow(participantList,'Не удалось загрузить участников','Обновите страницу или повторите выбор матрицы.');if(error.status===401)throw error}
 }
 function renderInviters(){
  const query=inviterSearch.value.trim().toLocaleLowerCase('ru'),eligible=adminParticipants.filter(p=>p.direct_count<2),matching=eligible.filter(p=>p.name.toLocaleLowerCase('ru').includes(query));
  const visible=matching.slice(0,100).map(p=>({id:p.id,title:`${p.name} · приглашений ${p.direct_count}/2`}));
  setOptions(inviteForm.elements.namedItem('parent'),visible,'Выберите пригласителя');
  document.querySelector('#admin-inviter-count').textContent=matching.length>100?`Показаны первые 100 из ${matching.length}. Уточните имя.`:`Доступно: ${matching.length}`;
  inviteForm.querySelector('button').disabled=!matching.length;
 }
 inviterSearch.addEventListener('input',()=>{resetInvitePreview();renderInviters()});
 inviteForm.elements.namedItem('parent').addEventListener('change',resetInvitePreview);inviteForm.elements.namedItem('name').addEventListener('input',resetInvitePreview);
 function renderAdminTree(){
  participantList.replaceChildren();const byId=new Map(adminParticipants.map(p=>[p.id,p])),children=new Map();let root=null;
  for(const p of adminParticipants){if(p.parent_id===null)root=p;else{if(!children.has(p.parent_id))children.set(p.parent_id,[]);children.get(p.parent_id).push(p)}}
  const matches=adminParticipants.filter(p=>p.name.toLocaleLowerCase('ru').includes(adminQuery)),visible=new Set();
  if(adminQuery)for(const p of matches){let current=p;while(current&&!visible.has(current.id)){visible.add(current.id);current=byId.get(current.parent_id)}}
  document.querySelector('#admin-tree-count').textContent=adminQuery?`Найдено: ${matches.length}`:`Всего участников: ${adminParticipants.length}`;
  const stack=root?[[root,0]]:[];let count=0;
  while(stack.length){
   const [p,depth]=stack.pop();if(adminQuery&&!visible.has(p.id))continue;count++;
   const kids=children.get(p.id)||[],expanded=Boolean(adminQuery)||!adminCollapsed.has(p.id);
   const line=document.createElement('div'),toggle=document.createElement('button'),row=document.createElement('button'),strong=document.createElement('strong'),small=document.createElement('span');
   line.className='admin-tree-line';line.style.paddingLeft=`${Math.min(depth,8)*15}px`;
   toggle.type='button';toggle.className='admin-tree-toggle';toggle.dataset.adminToggle=String(p.id);toggle.textContent=kids.length?(expanded?'▾':'▸'):'·';toggle.disabled=!kids.length||Boolean(adminQuery);toggle.setAttribute('aria-label',`${expanded?'Свернуть':'Развернуть'} ветку ${p.name}`);toggle.setAttribute('aria-expanded',String(expanded));
   row.type='button';row.className='admin-row admin-person-row';row.dataset.adminPerson=String(p.id);row.setAttribute('aria-pressed',String(detailPerson===p.id));strong.textContent=p.name;small.textContent=`Уровень ${p.active_level} · ${money(p.balance)} · приглашений ${p.direct_count}/2`;row.append(strong,small);line.append(toggle,row);participantList.append(line);
   if(expanded)for(let i=kids.length-1;i>=0;i--)stack.push([kids[i],depth+1]);
  }
  if(!count)addRow(participantList,adminQuery?'Участники не найдены':'Участников нет',adminQuery?'Попробуйте изменить запрос.':'');
 }
 adminSearch.addEventListener('input',()=>{adminQuery=adminSearch.value.trim().toLocaleLowerCase('ru');renderAdminTree()});
 document.querySelector('#admin-tree-expand').addEventListener('click',()=>{adminCollapsed.clear();adminQuery='';adminSearch.value='';renderAdminTree()});
 networkSelect.addEventListener('change',()=>{resetInvitePreview();resetLevelSummary();resetActivationProducts();resetOwnerPath();resetOutside();outsideLoad.disabled=!networkSelect.value;adminParticipants=[];adminCollapsed.clear();adminQuery='';adminTreeNetwork=null;adminSearch.value='';inviterSearch.value='';document.querySelector('#admin-inviter-count').textContent='';detailPerson=null;detailNameRevision=null;participantRename.disabled=true;detailVersion++;slotsVersion++;historyVersion++;historyCursor=null;historyFilter.value='';historyMore.hidden=true;detail.hidden=true;document.querySelector('#admin-detail-products').replaceChildren();loadParticipants().catch(handleFailure)});
 participantList.addEventListener('click',e=>{const toggle=e.target.closest('[data-admin-toggle]');if(toggle){const id=Number(toggle.dataset.adminToggle);if(adminCollapsed.has(id))adminCollapsed.delete(id);else adminCollapsed.add(id);renderAdminTree();return}const button=e.target.closest('[data-admin-person]');if(!button)return;detailPerson=Number(button.dataset.adminPerson);slotsOffset=0;historyCursor=null;historyFilter.value='';historyMore.hidden=true;detailLevel.value='1';participantList.querySelectorAll('[data-admin-person]').forEach(row=>row.setAttribute('aria-pressed',String(row===button)));loadParticipantDetail().catch(handleFailure)});
 async function loadParticipantDetail(){
  const id=detailPerson,network=Number(networkSelect.value),version=++detailVersion;if(!id||!network)return;
  detailNameRevision=null;participantRename.disabled=true;resetLevelSummary();resetActivationProducts();resetOwnerPath();detail.hidden=false;document.querySelector('#admin-detail-name').textContent='Загрузка…';document.querySelector('#admin-detail-history').replaceChildren();document.querySelector('#admin-detail-slots').replaceChildren();document.querySelector('#admin-detail-products').replaceChildren();addRow(document.querySelector('#admin-detail-products'),'Загрузка…','');
  document.querySelector('#admin-detail-status').textContent='';document.querySelector('#admin-detail-balance').textContent='—';document.querySelector('#admin-detail-pending').textContent='—';document.querySelector('#admin-detail-levels').textContent='—';document.querySelector('#admin-detail-next').textContent='';document.querySelector('#admin-detail-imported').hidden=true;document.querySelector('#admin-slot-person').hidden=true;document.querySelector('#admin-slot-detail').textContent='Загрузка…';shownSlots=[];slotsVersion++;
  const overview=await request(`/admin-api/participants/${id}/overview`);
  if(version!==detailVersion||detailPerson!==id||Number(networkSelect.value)!==network)return;
  if(overview.participant.network_id!==network){detail.hidden=true;return}
  document.querySelector('#admin-detail-name').textContent=overview.participant.name;detailNameRevision=overview.name_revision;participantRename.disabled=false;
  document.querySelector('#admin-detail-status').textContent=`Прямых приглашений: ${overview.direct_partners} из 2`;
  document.querySelector('#admin-detail-balance').textContent=money(overview.participant.balance);
  document.querySelector('#admin-detail-pending').textContent=money(overview.pending);
  document.querySelector('#admin-detail-levels').textContent=`${overview.participant.active_level} / 12`;
  document.querySelector('#admin-detail-next').textContent=overview.next_level?`Следующий сундук: ${overview.next_level}. До открытия не хватает ${money(overview.amount_needed)}.`:'Все сундуки открыты.';
  document.querySelector('#admin-detail-imported').hidden=!overview.reconstructed_from_import;
  const products=document.querySelector('#admin-detail-products');products.replaceChildren();
  if(!overview.participant.active_level)addRow(products,'Открытых сундуков нет','Продукты появятся здесь после виртуального открытия сундуков и назначения продуктов.');
  for(let level=1;level<=overview.participant.active_level;level++){
   const assignment=summary?.assignments.find(a=>a.network_id===network&&a.level===level),product=assignment&&summary.products.find(p=>p.id===assignment.product_id);
   addRow(products,`Сундук ${String(level).padStart(2,'0')}`,product?`${product.title} · ${product.has_draft?'черновик материала есть':'материал ещё не подготовлен'} · ${!product.publication_revision?'не опубликован':product.publication_withdrawn?'снят с публикации':product.publication_outdated?'опубликован, есть новые изменения':'опубликован'}`:'Продукт сейчас не назначен');
  }
  await Promise.all([loadDetailSlots(),loadHistory(true)]);
 }
 function resetLevelSummary(){levelSummaryVersion++;levelSummaryList.replaceChildren();levelSummaryList.hidden=true;levelSummaryLoad.disabled=false}
 levelSummaryLoad.addEventListener('click',async()=>{
  const id=detailPerson,network=Number(networkSelect.value),version=++levelSummaryVersion;if(!id||!network)return;
  levelSummaryLoad.disabled=true;levelSummaryList.hidden=false;levelSummaryList.replaceChildren();addRow(levelSummaryList,'Загрузка…','');
  try{
   const result=await request(`/admin-api/participants/${id}/level-summary`);
   if(version!==levelSummaryVersion||id!==detailPerson||network!==Number(networkSelect.value)||!csrf)return;
   levelSummaryList.replaceChildren();if(result.network_id!==network){addRow(levelSummaryList,'Матрица изменилась','Выберите участника заново.');return}
   for(const level of result.levels){
    const title=`Сундук ${String(level.level).padStart(2,'0')} · ${level.opened?'открыт':'закрыт'} · вход ${money(level.entry)}`;
    const description=`Слотов занято: ${level.occupied} из ${level.slots} · зачислено: ${level.credited_count} на ${money(level.credited_amount)} · ожидает: ${level.pending_count} на ${money(level.pending_amount)}`;
    addRow(levelSummaryList,title,description);
   }
  }catch(error){if(version!==levelSummaryVersion)return;levelSummaryList.replaceChildren();addRow(levelSummaryList,'Не удалось загрузить сводку','Проверьте данные и попробуйте ещё раз.');handleFailure(error)}
  finally{if(version===levelSummaryVersion)levelSummaryLoad.disabled=false}
 });
 function clearActivationEdition(){activationEditionVersion++;activationEdition.hidden=true;for(const id of ['#admin-activation-edition-title','#admin-activation-edition-description','#admin-activation-edition-price','#admin-activation-edition-body'])document.querySelector(id).textContent=''}
 document.querySelector('#admin-activation-edition-close').addEventListener('click',clearActivationEdition);
 participantRename.addEventListener('click',async()=>{
  const id=detailPerson,network=Number(networkSelect.value),revision=detailNameRevision,generation=authGeneration;
  if(!id||!network||revision===null)return;
  const original=document.querySelector('#admin-detail-name').textContent;
  const input=prompt('Исправьте имя виртуального участника. Баланс, матрица и история операций не изменятся.',original);if(input===null)return;
  const name=input.trim();if(!name||name.length>100){message.textContent='Укажите имя длиной от 1 до 100 символов.';return}if(name===original)return;
  const body={network_id:network,participant_id:id,name,expected_revision:revision},action=`rename:${id}`;participantRename.disabled=true;message.textContent='Сохранение имени…';
  try{
   const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);await request('/admin-api/participants/rename',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});
   if(generation!==authGeneration)return;pendingActions.delete(action);
   try{await showSummary();message.textContent='Имя виртуального участника изменено.'}catch(error){if(error.status===401)handleFailure(error);else message.textContent='Имя изменено, но обновить данные не удалось. Обновите страницу.'}
  }catch(error){if(generation!==authGeneration)return;if(error.status===409){pendingActions.delete(action);message.textContent='Имя уже изменено в другом окне. Обновите карточку и повторите.';if(detailPerson===id)loadParticipantDetail().catch(handleFailure)}else handleFailure(error)}
  finally{if(generation===authGeneration&&detailNameRevision!==null)participantRename.disabled=false}
 });
 function resetActivationProducts(){clearActivationEdition();activationProductsVersion++;activationProductsList.replaceChildren();activationProductsList.hidden=true;activationProductsLoad.disabled=false}
 activationProductsLoad.addEventListener('click',async()=>{
  const id=detailPerson,network=Number(networkSelect.value),version=++activationProductsVersion;if(!id||!network)return;
  clearActivationEdition();activationProductsLoad.disabled=true;activationProductsList.hidden=false;activationProductsList.replaceChildren();addRow(activationProductsList,'Загрузка…','');
  try{
   const result=await request(`/admin-api/participants/${id}/activation-products`);
   if(version!==activationProductsVersion||detailPerson!==id||Number(networkSelect.value)!==network||!csrf)return;
   activationProductsList.replaceChildren();if(result.network_id!==network)return;
   if(!result.activations.length)addRow(activationProductsList,'Записей активаций нет','Первый сундук корневого участника открывается при создании матрицы без отдельной записи.');
   for(const a of result.activations){
    const date=new Date(a.created_at),when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU');
    const prefix=`Виртуальная активация ${money(a.amount)}${when?' · '+when:''}`;
    let product='Назначение на момент активации неизвестно';
    if(a.status==='unassigned')product='Продукт не был назначен';
    else if(a.status==='unpublished')product=`${a.product_title} · активной публикации не было · ${a.product_price===null?'цена не указана':money(a.product_price)}`;
    else if(a.status==='published')product=`${a.product_title} · опубликованная версия ${a.publication_revision} · ${a.product_price===null?'цена не указана':money(a.product_price)} · ${a.edition_available?'версия сохранена для администратора':'материал версии недоступен'}`;
    if(!a.edition_available){addRow(activationProductsList,`Сундук ${String(a.level).padStart(2,'0')} · ${product}`,prefix);continue}
    const row=document.createElement('div'),info=document.createElement('div'),heading=document.createElement('strong'),description=document.createElement('span'),button=document.createElement('button');
    row.className='admin-row admin-row-actions';heading.textContent=`Сундук ${String(a.level).padStart(2,'0')} · ${product}`;description.textContent=prefix;info.append(heading,description);button.type='button';button.className='admin-inline-action';button.dataset.activationEdition=String(a.activation_id);button.textContent='Посмотреть версию';row.append(info,button);activationProductsList.append(row);
   }
  }catch(error){if(version!==activationProductsVersion)return;activationProductsList.replaceChildren();addRow(activationProductsList,'Не удалось загрузить историю','Попробуйте ещё раз.');handleFailure(error)}
  finally{if(version===activationProductsVersion)activationProductsLoad.disabled=false}
 });
 activationProductsList.addEventListener('click',async e=>{
  const button=e.target.closest('[data-activation-edition]'),id=detailPerson,network=Number(networkSelect.value);if(!button||!id||!network)return;
  const activation=Number(button.dataset.activationEdition),version=++activationEditionVersion;
  activationEdition.hidden=false;document.querySelector('#admin-activation-edition-title').textContent='Загрузка…';document.querySelector('#admin-activation-edition-description').textContent='';document.querySelector('#admin-activation-edition-price').textContent='';document.querySelector('#admin-activation-edition-body').textContent='';
  try{
   const data=await request(`/admin-api/participants/${id}/activation-products/${activation}/edition`);
   if(version!==activationEditionVersion||id!==detailPerson||network!==Number(networkSelect.value)||!csrf)return;
   document.querySelector('#admin-activation-edition-title').textContent=`Сундук ${String(data.level).padStart(2,'0')} · ${data.title} · версия ${data.revision}`;
   document.querySelector('#admin-activation-edition-description').textContent=data.description;document.querySelector('#admin-activation-edition-price').textContent=data.price===null?'Цена не указана':money(data.price);document.querySelector('#admin-activation-edition-body').textContent=data.body;
  }catch(error){if(version!==activationEditionVersion)return;clearActivationEdition();if(error.status===400)message.textContent='Версия недоступна: возможно, продукт был удалён. Обновите историю активаций.';else handleFailure(error)}
 });
 function resetOwnerPath(){ownerPathVersion++;ownerPathList.replaceChildren();ownerPathList.hidden=true;ownerPathLoad.disabled=false}
 ownerPathLoad.addEventListener('click',async()=>{
  const id=detailPerson,network=Number(networkSelect.value),version=++ownerPathVersion;if(!id||!network)return;
  ownerPathLoad.disabled=true;ownerPathList.hidden=false;ownerPathList.replaceChildren();addRow(ownerPathList,'Загрузка…','');
  try{
   const result=await request(`/admin-api/participants/${id}/slot-owners-preview`);
   if(version!==ownerPathVersion||detailPerson!==id||Number(networkSelect.value)!==network||!csrf)return;
   ownerPathList.replaceChildren();if(result.network_id!==network){addRow(ownerPathList,'Матрица изменилась','Выберите участника заново.');return}
   for(const item of result.positions){
    const title=`Сундук ${String(item.level).padStart(2,'0')}`;
    if(item.source==='missing'){addRow(ownerPathList,title,`Нет предварительной записи: позиция ${item.distance_above_root} выше корня.`);continue}
    const source=item.source==='plan'?`предварительная запись, ${item.distance_above_root} выше корня`:item.source==='connected'?`подключённый владелец, ${item.distance_above_root} выше корня`:'участник дерева';
    addRow(ownerPathList,title,`${item.name} · ${source} · уровень ${item.active_level} · ${item.active_level>=item.level?'нужный уровень открыт':'нужный уровень закрыт'}`);
   }
  }catch(error){if(version!==ownerPathVersion)return;ownerPathList.replaceChildren();addRow(ownerPathList,'Не удалось загрузить владельцев','Попробуйте ещё раз.');handleFailure(error)}
  finally{if(version===ownerPathVersion)ownerPathLoad.disabled=false}
 });
 function ownerSerial(){return JSON.stringify({name:ownerForm.elements.namedItem('name').value,level:ownerForm.elements.namedItem('active_level').value,balance:ownerForm.elements.namedItem('balance').value})}
 function ownerDirty(){return !ownerForm.hidden&&ownerSerial()!==ownerOriginal}
 function resetOwnerPlans(){resetReplayHistory();replayHistoryLoad.disabled=true;resetOwnerAudit();ownerAuditLoad.disabled=true;resetReplay();ownerVersion++;ownerPlans=[];ownerLive=[];ownerConnected=false;ownerConnectPending=null;ownerConnect.disabled=true;ownerConnectStatus.textContent='';ownerNetworkValue='';ownerDistanceValue='';ownerOriginal='';ownerPending=null;ownerNetwork.replaceChildren();ownerDistance.value='';ownerDistance.disabled=false;ownerForm.reset();ownerForm.hidden=true;ownerStatus.textContent=''}
 function selectOwnerPosition(){
  ownerDistanceValue=ownerDistance.value;ownerForm.reset();ownerStatus.textContent='';ownerPending=null;
  const plan=ownerPlans.find(p=>String(p.distance)===ownerDistanceValue);ownerForm.hidden=!ownerNetworkValue||!ownerDistanceValue;
  if(plan){ownerForm.elements.namedItem('name').value=plan.name;ownerForm.elements.namedItem('active_level').value=String(plan.active_level);ownerForm.elements.namedItem('balance').value=String(plan.balance);ownerStatus.textContent=`Сохранённая предварительная запись · версия ${plan.revision}`}
  ownerForm.querySelector('button[type=submit]').disabled=ownerConnected;for(const field of ownerForm.querySelectorAll('input'))field.readOnly=ownerConnected;
  if(plan&&ownerConnected){const live=ownerLive.find(x=>x.distance===plan.distance);ownerStatus.textContent=live?`Начальные данные сохранены. При последней загрузке: уровень ${live.active_level}, баланс ${money(live.balance)}, ожидает ${money(live.pending)}.`:'Подключено; данные недоступны.'}
  ownerOriginal=ownerSerial();
 }
 ownerNetwork.addEventListener('change',async()=>{
  if(ownerDirty()&&!confirm('Есть несохранённые данные владельца. Перейти без сохранения?')){ownerNetwork.value=ownerNetworkValue;return}
  resetReplayHistory();replayHistoryLoad.disabled=true;resetOwnerAudit();ownerAuditLoad.disabled=true;resetReplay();const selected=ownerNetwork.value,version=++ownerVersion;ownerNetworkValue=selected;ownerPlans=[];ownerLive=[];ownerConnected=false;ownerConnectPending=null;ownerConnect.disabled=true;ownerConnectStatus.textContent='';ownerDistance.value='';selectOwnerPosition();
  if(!selected)return;ownerStatus.textContent='';ownerDistance.disabled=true;
  try{const data=await request(`/admin-api/networks/${encodeURIComponent(selected)}/boundary-owner-plans`);if(version!==ownerVersion||selected!==ownerNetworkValue)return;ownerPlans=data.plans;ownerLive=data.live;ownerConnected=data.connected;replayHistoryLoad.disabled=!data.replay;ownerConnect.disabled=ownerConnected||ownerPlans.length!==12;ownerConnectStatus.textContent=ownerConnected?`Владельцы подключены.${data.replay?` Обработано прошлых виртуальных событий: ${data.replay.event_count}.`:''} Ниже показаны исходные данные; текущий уровень и баланс отображаются при выборе позиции.`:'Подключение к пустой матрице либо перерасчёт после предварительной проверки.';replayLoad.disabled=ownerConnected;ownerAuditLoad.disabled=false}
  catch(error){if(version!==ownerVersion)return;ownerNetworkValue='';ownerNetwork.value='';handleFailure(error)}finally{if(version===ownerVersion)ownerDistance.disabled=false}
 });
 ownerDistance.addEventListener('change',()=>{if(ownerDirty()&&!confirm('Есть несохранённые данные владельца. Перейти без сохранения?')){ownerDistance.value=ownerDistanceValue;return}selectOwnerPosition()});
 ownerForm.addEventListener('submit',async e=>{
  e.preventDefault();if(!ownerNetworkValue||!ownerDistanceValue||ownerConnected)return;
  const network=ownerNetworkValue,distance=ownerDistanceValue,version=ownerVersion,submitted=ownerSerial(),previous=ownerPlans.find(p=>String(p.distance)===distance),button=ownerForm.querySelector('button');
  const body={network_id:Number(network),distance:Number(distance),name:ownerForm.elements.namedItem('name').value.trim(),active_level:Number(ownerForm.elements.namedItem('active_level').value),balance:Number(ownerForm.elements.namedItem('balance').value),expected_revision:previous?.revision||0};
  if(!body.name)return;button.disabled=true;ownerStatus.textContent='Сохранение…';
  try{ownerPending=requestKey(ownerPending,body);const saved=await request('/admin-api/boundary-owner-plan',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':ownerPending.key},body:ownerPending.serial});if(version!==ownerVersion||network!==ownerNetworkValue||distance!==ownerDistanceValue)return;ownerPending=null;resetOwnerAudit();ownerAuditLoad.disabled=false;resetReplay();replayLoad.disabled=false;ownerPlans=ownerPlans.filter(p=>p.distance!==body.distance);ownerPlans.push({...body,revision:saved.revision,updated_at:saved.updated_at});ownerConnect.disabled=ownerPlans.length!==12;if(ownerSerial()===submitted)ownerForm.elements.namedItem('name').value=body.name;ownerOriginal=JSON.stringify({name:body.name,level:String(body.active_level),balance:String(body.balance)});ownerStatus.textContent=`Предварительная запись сохранена · версия ${saved.revision}. Начисления не изменены.`}
  catch(error){if(version!==ownerVersion)return;if(error.status===409){ownerPending=null;ownerStatus.textContent='Данные изменены в другом окне. Скопируйте несохранённые данные и заново выберите матрицу.'}else handleFailure(error)}finally{button.disabled=false}
 });
 ownerConnect.addEventListener('click',async()=>{
  if(!ownerNetworkValue||ownerConnected||ownerPlans.length!==12)return;
  if(ownerDirty()){ownerConnectStatus.textContent='Сначала сохраните или отмените несохранённые данные владельца.';return}
  const network=ownerNetworkValue,version=ownerVersion,ordered=[...ownerPlans].sort((a,b)=>a.distance-b.distance);
  if(ordered.some((p,i)=>p.distance!==i+1)){ownerConnectStatus.textContent='Заполните все 12 позиций.';return}
  if(!confirm('Подключить 12 виртуальных владельцев к этой новой пустой матрице? Их указанные уровни и балансы станут начальными. Другие ветви и неизвестные ожидания не учитываются. Через кабинет отменить подключение нельзя; существующие или импортированные сети не поддерживаются. Продолжить?'))return;
  const body={network_id:Number(network),expected_revisions:ordered.map(p=>p.revision)};ownerConnect.disabled=true;ownerConnectStatus.textContent='Подключение…';
  try{
   ownerConnectPending=requestKey(ownerConnectPending,body);await request('/admin-api/boundary-connect',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':ownerConnectPending.key},body:ownerConnectPending.serial});
   if(version!==ownerVersion||network!==ownerNetworkValue)return;ownerConnectPending=null;ownerConnected=true;resetReplay();ownerConnectStatus.textContent='Подключено. Начальные записи больше не редактируются; обновите данные для просмотра текущих состояний.';ownerForm.querySelector('button[type=submit]').disabled=true;
   try{const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-owner-plans`);if(version!==ownerVersion||network!==ownerNetworkValue)return;ownerLive=data.live;selectOwnerPosition();await showSummary();message.textContent='Виртуальные владельцы подключены к пустой матрице.'}catch(error){if(error.status===401)handleFailure(error);else ownerConnectStatus.textContent='Подключение выполнено, но обновить данные не удалось. Выберите матрицу заново.'}
  }catch(error){if(version!==ownerVersion)return;if(error.status===409){ownerConnectPending=null;ownerConnectStatus.textContent='Записи изменились. Выберите матрицу заново и проверьте данные.'}else if(error.status===400){ownerConnectPending=null;ownerConnectStatus.textContent='Подключение не выполнено: матрица должна быть новой и пустой, а уровни и балансы — согласованными.'}else handleFailure(error)}
  finally{if(version===ownerVersion)ownerConnect.disabled=ownerConnected||ownerPlans.length!==12}
 });
 function resetOwnerAudit(){ownerAuditVersion++;ownerAuditCursor=null;ownerAuditList.replaceChildren();ownerAuditList.hidden=true;ownerAuditMore.hidden=true}
 async function loadOwnerAudit(reset){
  const network=ownerNetworkValue,before=reset?null:ownerAuditCursor,version=++ownerAuditVersion;if(!network||(!reset&&!before))return;
  ownerAuditLoad.disabled=true;ownerAuditMore.hidden=true;if(reset){ownerAuditCursor=null;ownerAuditList.hidden=false;ownerAuditList.replaceChildren();addRow(ownerAuditList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-owner-audit${before?'?before='+encodeURIComponent(before):''}`);
   if(version!==ownerAuditVersion||network!==ownerNetworkValue||!csrf)return;if(reset)ownerAuditList.replaceChildren();
   if(reset&&!data.events.length)addRow(ownerAuditList,'Изменений пока нет','Здесь появятся сохранения предварительных записей.');
   for(const event of data.events){const date=new Date(event.created_at),when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU');addRow(ownerAuditList,`Позиция ${event.distance} выше корня · версия ${event.revision}`,[event.actor,when].filter(Boolean).join(' · '))}
   ownerAuditCursor=data.next_before;ownerAuditMore.hidden=ownerAuditCursor===null;
  }catch(error){if(version!==ownerAuditVersion)return;if(reset){ownerAuditList.replaceChildren();addRow(ownerAuditList,'Не удалось загрузить историю','Попробуйте ещё раз.')}else ownerAuditMore.hidden=false;handleFailure(error)}
  finally{if(version===ownerAuditVersion)ownerAuditLoad.disabled=!ownerNetworkValue}
 }
 ownerAuditLoad.addEventListener('click',()=>loadOwnerAudit(true));ownerAuditMore.addEventListener('click',()=>loadOwnerAudit(false));
 function resetReplay(){replayVersion++;replaySnapshot=null;replayPending=null;replayImported=false;replayApply.hidden=true;replayApply.disabled=false;replayCheck.hidden=true;replayCheck.disabled=false;replayCheckStatus.textContent='';replayResult.replaceChildren();replayLoad.disabled=true}
 replayLoad.addEventListener('click',async()=>{
  const network=ownerNetworkValue,version=++replayVersion;if(!network)return;if(ownerDirty()){replayCheckStatus.textContent='Сначала сохраните или отмените несохранённые данные владельца.';return}replaySnapshot=null;replayPending=null;replayApply.hidden=true;replayCheck.hidden=true;replayCheckStatus.textContent='';replayLoad.disabled=true;replayResult.replaceChildren();addRow(replayResult,'Расчёт…','');
  try{
   const result=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-replay-preview`);
   if(version!==replayVersion||ownerNetworkValue!==network||!csrf)return;replayResult.replaceChildren();
   if(!result.ready){const reasons={missing_plans:`Не заполнены позиции: ${(result.missing||[]).join(', ')}.`,balance_requires_opening:`Проверьте уровень и баланс на позициях: ${(result.positions||[]).join(', ')}. Указанного баланса уже достаточно для следующего открытия.`,too_many_events:`Слишком много событий для этого предварительного расчёта (более ${result.limit}).`};addRow(replayResult,'Расчёт пока недоступен',reasons[result.reason]||'Проверьте данные.');return}
   replaySnapshot=result.snapshot;replayImported=result.imported;replayApply.hidden=!result.can_apply;replayCheck.hidden=false;replayCheck.disabled=false;replayCheckStatus.textContent='Расчёт основан на сохранённых данных на момент его выполнения.';
   addRow(replayResult,'Условный результат',`Событий: ${result.events.length}. Данные не изменены. Неизвестные прошлые начисления и сеть выше 12-й позиции не учтены.`);
   for(const o of result.owners){if(o.level!==o.initial_level||o.balance!==o.initial_balance||o.pending_from_replay)addRow(replayResult,`${o.distance} выше корня · ${o.name}`,`Уровень: ${o.initial_level} → ${o.level} · баланс: ${money(o.initial_balance)} → ${money(o.balance)} · ожидает по событиям расчёта: ${money(o.pending_from_replay)}`)}
   for(const event of result.events)addRow(replayResult,`Активация #${event.activation_id} · ${event.participant_name} · сундук ${event.level}`,`${money(event.amount)} · ${event.owner_name} (${event.owner_distance} выше корня) · ${event.status==='credited'?'условно зачислено при обработке':'условно отправлено в ожидание при обработке'}`);
   if(result.imported)addRow(replayResult,result.archive_verified?'Восстановленная история':'Архив не прошёл проверку',result.archive_verified?'Расчёт использует события, восстановленные на сервере из браузерной копии. Их порядок и даты могут отличаться от исходных; пропущенные в копии данные не восстанавливаются.':'Применение недоступно: не удалось подтвердить целостность и согласованность архивной копии.');
   if(result.new_outside_events)addRow(replayResult,'Расчёт неполный',`При автоматических открытиях возникло ещё ${result.new_outside_events} событий за пределами 12 позиций; получатели этих событий не определены.`);
  }catch(error){if(version!==replayVersion)return;replayResult.replaceChildren();addRow(replayResult,'Не удалось выполнить расчёт','Проверьте данные и попробуйте ещё раз.');handleFailure(error)}finally{if(version===replayVersion)replayLoad.disabled=!ownerNetworkValue}
 });
 replayCheck.addEventListener('click',async()=>{
  if(!ownerNetworkValue||!replaySnapshot)return;
  if(ownerDirty()){replayCheckStatus.textContent='Сначала сохраните или отмените несохранённые данные владельца.';return}
  const network=ownerNetworkValue,snapshot=replaySnapshot,version=++replayVersion;
  replayCheck.disabled=true;replayLoad.disabled=true;replayCheckStatus.textContent='Проверяем сохранённые данные…';
  try{
   const current=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-replay-preview`);
   if(version!==replayVersion||network!==ownerNetworkValue||!csrf)return;
   if(!current.ready||current.snapshot!==snapshot){replayCheckStatus.textContent='Данные изменились. Этот расчёт устарел — выполните его заново.';replaySnapshot=null;replayApply.hidden=true;replayCheck.hidden=true}
   else replayCheckStatus.textContent='На момент проверки исходные данные не изменились. Они могут измениться позже.';
  }catch(error){if(version!==replayVersion)return;replayCheckStatus.textContent='Не удалось проверить актуальность расчёта.';handleFailure(error)}
  finally{if(version===replayVersion){replayCheck.disabled=false;replayLoad.disabled=!ownerNetworkValue}}
 });
 replayApply.addEventListener('click',async()=>{
  if(!ownerNetworkValue||!replaySnapshot||ownerConnected)return;
  if(ownerDirty()){replayCheckStatus.textContent='Сначала сохраните или отмените несохранённые данные владельца.';return}
  const network=ownerNetworkValue,snapshot=replaySnapshot,version=replayVersion;
  if(!confirm('Подключить указанных виртуальных владельцев и применить показанный расчёт прошлых событий? Действие изменит виртуальные балансы и может открыть сундуки. Неизвестные ожидания и другие ветви не учтены. Отмена через кабинет не предусмотрена.'))return;
  if(replayImported&&!confirm('Это импортированная матрица. События были восстановлены из браузерной копии; исходные даты, порядок и отсутствующие сведения не подтверждены. Подтверждаете обработку именно восстановленной серверной истории?'))return;
  const body={network_id:Number(network),snapshot,accept_reconstructed:replayImported};replayApply.disabled=true;replayLoad.disabled=true;replayCheck.disabled=true;replayCheckStatus.textContent='Применение…';
  try{
   replayPending=requestKey(replayPending,body);const result=await request('/admin-api/boundary-replay-apply',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':replayPending.key},body:replayPending.serial});
   if(version!==replayVersion||network!==ownerNetworkValue)return;replayPending=null;ownerConnected=true;resetReplay();ownerConnect.disabled=true;ownerForm.querySelector('button[type=submit]').disabled=true;ownerConnectStatus.textContent=`Подключено. Обработано виртуальных событий: ${result.replayed_count}.`;
   try{const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-owner-plans`);if(network!==ownerNetworkValue)return;ownerLive=data.live;replayHistoryLoad.disabled=!data.replay;selectOwnerPosition();await showSummary();message.textContent='Виртуальный перерасчёт применён.'}catch(error){if(error.status===401)handleFailure(error);else ownerConnectStatus.textContent='Перерасчёт применён, но обновить данные не удалось. Выберите матрицу заново.'}
  }catch(error){if(version!==replayVersion)return;if(error.status===409){replayPending=null;replaySnapshot=null;replayApply.hidden=true;replayCheck.hidden=true;replayCheckStatus.textContent='Данные изменились. Выполните предварительный расчёт заново.'}else if(error.status===400){replayPending=null;replayCheckStatus.textContent='Применение недоступно: проверьте ограничения и выполните расчёт заново.'}else handleFailure(error)}
  finally{if(version===replayVersion){replayApply.disabled=false;replayLoad.disabled=!ownerNetworkValue;replayCheck.disabled=false}}
 });
 function resetReplayHistory(){replayHistoryVersion++;replayHistoryList.replaceChildren();replayHistoryList.hidden=true}
 replayHistoryLoad.addEventListener('click',async()=>{
  const network=ownerNetworkValue,version=++replayHistoryVersion;if(!network)return;
  replayHistoryLoad.disabled=true;replayHistoryList.hidden=false;replayHistoryList.replaceChildren();addRow(replayHistoryList,'Загрузка…','');
  try{
   const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/boundary-replay-audit`);
   if(version!==replayHistoryVersion||network!==ownerNetworkValue||!csrf)return;replayHistoryList.replaceChildren();
   if(!data.history){addRow(replayHistoryList,'Запись не найдена','Для этой матрицы подтверждённого перерасчёта нет.');return}
   const date=new Date(data.history.created_at),when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU');
   addRow(replayHistoryList,data.reconstructed?'Подтверждённый перерасчёт восстановленной истории':'Подтверждённый виртуальный перерасчёт',`${data.history.actor} · ${when} · событий: ${data.history.event_count}`);
   if(!data.details_available){addRow(replayHistoryList,'Подробности недоступны','Перерасчёт был записан до добавления подробного журнала.');return}
   for(const o of data.owners){if(o.final_level!==o.initial_level||o.final_balance!==o.initial_balance||o.final_pending)addRow(replayHistoryList,`${o.distance} выше корня · ${o.name}`,`На момент подтверждения: уровень ${o.initial_level} → ${o.final_level} · баланс ${money(o.initial_balance)} → ${money(o.final_balance)} · ожидало ${money(o.final_pending)}`)}
   for(const e of data.events)addRow(replayHistoryList,`Активация #${e.activation_id} · ${e.source_name} · сундук ${e.level}`,`${money(e.amount)} · позиция ${e.owner_distance} выше корня · ${e.processing_status==='credited'?'зачислено при обработке':'отправлено в ожидание при обработке'}`);
  }catch(error){if(version!==replayHistoryVersion)return;replayHistoryList.replaceChildren();addRow(replayHistoryList,'Не удалось загрузить запись','Попробуйте ещё раз.');handleFailure(error)}
  finally{if(version===replayHistoryVersion)replayHistoryLoad.disabled=!ownerConnected}
 });
 function resetOutside(){outsideVersion++;outsideCursor=null;outsideList.replaceChildren();outsideList.hidden=true;outsideMore.hidden=true}
 async function loadOutside(reset){
  const network=networkSelect.value,before=reset?null:outsideCursor,version=++outsideVersion;
  if(!network||(!reset&&!before))return;
  outsideLoad.disabled=true;outsideMore.hidden=true;
  if(reset){outsideCursor=null;outsideList.hidden=false;outsideList.replaceChildren();addRow(outsideList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/networks/${encodeURIComponent(network)}/outside-rewards${before?'?before='+encodeURIComponent(before):''}`);
   if(version!==outsideVersion||networkSelect.value!==network||!csrf)return;
   if(reset)outsideList.replaceChildren();
   if(reset&&!data.events.length)addRow(outsideList,'Событий не найдено','Для этой матрицы нет сохранённых активаций с получателем за границей дерева.');
   for(const event of data.events){const date=new Date(event.created_at),when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU'),position=event.distance_above_root?`позиция владельца: ${event.distance_above_root} над корнем`:'позицию необходимо проверить';addRow(outsideList,`${event.participant_name} · сундук ${event.level}`,`Активация #${event.activation_id} · виртуальная сумма ${money(event.amount)}${when?' · '+when:''} · ${position} · имя владельца не определено`)}
   outsideCursor=data.next_before;outsideMore.hidden=outsideCursor===null;
  }catch(error){if(version!==outsideVersion)return;if(reset){outsideList.replaceChildren();addRow(outsideList,'Не удалось загрузить события','Попробуйте ещё раз.')}else outsideMore.hidden=false;handleFailure(error)}
  finally{if(version===outsideVersion)outsideLoad.disabled=!networkSelect.value}
 }
 outsideLoad.addEventListener('click',()=>loadOutside(true));outsideMore.addEventListener('click',()=>loadOutside(false));
 async function loadHistory(reset){
  const id=detailPerson,network=Number(networkSelect.value),kind=historyFilter.value,version=++historyVersion;if(!id||!network)return;
  const target=document.querySelector('#admin-detail-history');
  const before=reset?null:historyCursor;if(!reset&&!before)return;
  historyMore.hidden=true;
  if(reset){historyCursor=null;target.replaceChildren();addRow(target,'Загрузка…','')}
  const query=new URLSearchParams();if(kind)query.set('kind',kind);if(before)query.set('before',String(before));
  try{
   const data=await request(`/admin-api/participants/${id}/history${query.size?'?'+query.toString():''}`);
   if(version!==historyVersion||detailPerson!==id||Number(networkSelect.value)!==network||historyFilter.value!==kind)return;
   if(reset)target.replaceChildren();
   const kinds={activation:'Активация',pending:'Передано в ожидание',credit:'Зачисление',debit:'Списание',outside:'При активации получатель не был определён'};
   if(reset&&!data.events.length)addRow(target,'Операций пока нет',kind?'Выберите другой тип операции.':'Новые операции появятся здесь.');
   for(const event of data.events){const sign=event.amount>0?'+':event.amount<0?'−':'',amount=event.amount?`${sign}${money(Math.abs(event.amount))}`:'без изменения баланса';const dt=new Date(event.created_at);const time=Number.isNaN(dt.getTime())?'':dt.toLocaleString('ru-RU');addRow(target,`${kinds[event.kind]||'Операция'} · сундук ${event.level}`,`${amount} · баланс ${money(event.balance_after)}${time?' · '+time:''}`)}
   historyCursor=data.next_before;historyMore.hidden=historyCursor===null;
  }catch(error){if(version!==historyVersion)return;if(reset){target.replaceChildren();addRow(target,'Не удалось загрузить историю','Попробуйте снова выбрать участника.')}else historyMore.hidden=false;throw error}
 }
 historyFilter.addEventListener('change',()=>loadHistory(true).catch(handleFailure));
 historyMore.addEventListener('click',()=>loadHistory(false).catch(handleFailure));
 async function loadDetailSlots(){
  const id=detailPerson,network=Number(networkSelect.value),level=Number(detailLevel.value),offset=slotsOffset,version=++slotsVersion;if(!id||!network)return;
  shownSlots=[];document.querySelector('#admin-detail-slots').replaceChildren();document.querySelector('#admin-slot-person').hidden=true;document.querySelector('#admin-slot-detail').textContent='Загрузка слотов…';
  const data=await request(`/admin-api/participants/${id}/slots/${level}/${offset}`);
  if(version!==slotsVersion||detailPerson!==id||Number(networkSelect.value)!==network||Number(detailLevel.value)!==level)return;
  slotsTotal=data.total;document.querySelector('#admin-detail-level-status').textContent=data.open?'Открыт':'Закрыт';
  const grid=document.querySelector('#admin-detail-slots');grid.replaceChildren();shownSlots=data.slots;
  document.querySelector('#admin-slot-detail').textContent='Выберите слот, чтобы увидеть подробности.';document.querySelector('#admin-slot-person').hidden=true;
  for(const slot of data.slots){const item=document.createElement('button');item.type='button';item.className='admin-slot '+(slot.status==='active'?'active':slot.status==='awaiting_activation'?'waiting':'empty');const status=slot.status==='empty'?'Свободен':slot.status==='awaiting_activation'?'Ожидает активации':slot.reward_status==='pending'?'Активирован, начисление ожидает открытия':'Активирован';item.textContent=String(slot.position);item.title=slot.participant?`${slot.participant.name} · ${status}`:status;item.dataset.slot=String(slot.position);item.setAttribute('aria-pressed','false');item.setAttribute('aria-label',`Слот ${slot.position}: ${item.title}`);grid.append(item)}
  document.querySelector('#admin-slots-page').textContent=`${offset+1}–${Math.min(offset+32,slotsTotal)} из ${slotsTotal}`;
  document.querySelector('#admin-slots-prev').disabled=offset===0;document.querySelector('#admin-slots-next').disabled=offset+32>=slotsTotal;
 }
 document.querySelector('#admin-detail-slots').addEventListener('click',e=>{
  const button=e.target.closest('[data-slot]');if(!button)return;const slot=shownSlots.find(s=>s.position===Number(button.dataset.slot));if(!slot)return;
  document.querySelectorAll('#admin-detail-slots [data-slot]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
  const target=document.querySelector('#admin-slot-person');target.hidden=!slot.participant;
  if(slot.participant)target.dataset.participant=String(slot.participant.id);
  let text=`Слот ${slot.position} · `;
  if(!slot.participant)text+='свободен.';
  else if(slot.status==='awaiting_activation')text+=`${slot.participant.name} · ожидает активации этого уровня.`;
  else if(slot.reward_status==='pending')text+=`${slot.participant.name} · уровень активирован, начисление ожидает открытия сундука.`;
  else if(slot.reward_status==='credited')text+=`${slot.participant.name} · уровень активирован, виртуальное начисление зачислено.`;
  else text+=`${slot.participant.name} · уровень активирован; данные о начислении недоступны.`;
  document.querySelector('#admin-slot-detail').textContent=text;
 });
 document.querySelector('#admin-slot-person').addEventListener('click',e=>{
  const id=Number(e.currentTarget.dataset.participant);adminCollapsed.clear();adminQuery='';adminSearch.value='';renderAdminTree();
  const button=participantList.querySelector(`[data-admin-person="${id}"]`);
  if(button){button.click();detail.scrollIntoView({behavior:'smooth',block:'start'})}
  else message.textContent='Не удалось найти участника в текущей матрице.';
 });
 detailLevel.addEventListener('change',()=>{slotsOffset=0;loadDetailSlots().catch(handleFailure)});
 document.querySelector('#admin-slots-prev').addEventListener('click',()=>{if(slotsOffset>0){slotsOffset-=32;loadDetailSlots().catch(handleFailure)}});
 document.querySelector('#admin-slots-next').addEventListener('click',()=>{if(slotsOffset+32<slotsTotal){slotsOffset+=32;loadDetailSlots().catch(handleFailure)}});
 function resetInvitePreview(){invitePreviewVersion++;invitePreviewDoc=null;pendingInvite=null;invitePreview.hidden=true;invitePreview.replaceChildren();inviteConfirm.hidden=true;inviteConfirm.disabled=false;inviteForm.querySelector('button[type=submit]').disabled=inviteForm.elements.namedItem('parent').options.length<=1}
 inviteForm.addEventListener('submit',async e=>{
  e.preventDefault();const button=inviteForm.querySelector('button[type=submit]'),body={network_id:Number(networkSelect.value),parent_id:Number(inviteForm.elements.namedItem('parent').value),name:inviteForm.elements.namedItem('name').value.trim()};
  if(!body.network_id||!body.parent_id||!body.name){message.textContent='Выберите матрицу, пригласителя и укажите имя.';return}
  resetInvitePreview();const version=invitePreviewVersion;button.disabled=true;invitePreview.hidden=false;addRow(invitePreview,'Расчёт…','');
  try{
   const result=await request('/admin-api/invite-preview',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify(body)});
   if(version!==invitePreviewVersion||!csrf)return;invitePreview.replaceChildren();
   if(!result.ready){addRow(invitePreview,'Предварительный расчёт недоступен',result.reason==='too_many_participants'?'Матрица превышает предел предварительного расчёта (2000 участников).':'Слишком много последствий для одного предварительного расчёта.');return}
   invitePreviewDoc={...body,snapshot:result.snapshot};addRow(invitePreview,'Последствия в копии данных','Ничего ещё не изменено. Подтвердите добавление ниже; при изменении исходных данных понадобится новый расчёт.');
   const labels={activation:'Открытие сундука',credit:'Зачисление',debit:'Списание',pending:'Ожидание открытия уровня',outside:'Получатель не определён'};
   for(const event of result.events){
    let info=`${labels[event.kind]||event.kind} · сундук ${event.level}`;
    if(event.kind==='activation'){
     info+=` · виртуальная сумма ${money(event.activation_amount)}`;
     if(event.product_status==='unassigned')info+=' · продукт не назначен';
     else if(event.product_status==='unpublished')info+=` · ${event.product_title}: нет активной публикации`;
     else if(event.product_status==='published')info+=` · ${event.product_title}, версия ${event.publication_revision}${event.product_price===null?' · цена не указана':event.product_price!==event.activation_amount?` · цена продукта ${money(event.product_price)} отличается`:''}`;
    }else if(event.kind==='credit'||event.kind==='debit'||event.kind==='pending')info+=` · ${money(event.amount)} · баланс после события ${money(event.balance_after)}`;
    else if(event.kind==='outside')info+=' · за границей смоделированной сети';
    addRow(invitePreview,event.participant_name,info);
   }
   inviteConfirm.hidden=false;
  }catch(error){if(version!==invitePreviewVersion)return;invitePreview.replaceChildren();addRow(invitePreview,'Не удалось рассчитать последствия','Проверьте данные и попробуйте ещё раз.');handleFailure(error)}
  finally{if(version===invitePreviewVersion)button.disabled=inviteForm.elements.namedItem('parent').options.length<=1}
 });
 inviteConfirm.addEventListener('click',async()=>{
  if(!invitePreviewDoc)return;const body=invitePreviewDoc,version=invitePreviewVersion,generation=authGeneration;
  if(!confirm('Подтвердить добавление виртуального участника и показанные изменения? Реальных покупок и выплат нет.'))return;
  const controls=[networkSelect,inviterSearch,inviteForm.elements.namedItem('parent'),inviteForm.elements.namedItem('name'),inviteForm.querySelector('button[type=submit]'),inviteConfirm];controls.forEach(c=>c.disabled=true);message.textContent='Добавление участника…';
  try{pendingInvite=requestKey(pendingInvite,body);await request('/admin-api/invitations-confirm',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingInvite.key},body:pendingInvite.serial});if(version!==invitePreviewVersion||generation!==authGeneration)return;pendingInvite=null;inviteForm.elements.namedItem('name').value='';resetInvitePreview();try{await showSummary();message.textContent='Виртуальный участник добавлен.'}catch{message.textContent='Участник добавлен, но обновить данные не удалось. Обновите страницу.'}}
  catch(error){if(version!==invitePreviewVersion||generation!==authGeneration)return;if(error.status===409){resetInvitePreview();message.textContent='Данные матрицы или продуктов изменились. Рассчитайте последствия заново.'}else handleFailure(error)}
  finally{if(generation===authGeneration){networkSelect.disabled=false;inviterSearch.disabled=false;inviteForm.elements.namedItem('parent').disabled=false;inviteForm.elements.namedItem('name').disabled=false;inviteForm.querySelector('button[type=submit]').disabled=inviteForm.elements.namedItem('parent').options.length<=1;inviteConfirm.disabled=false}}
 });
 function resetImport(){importVersion++;importDoc=null;importCanCommit=false;pendingImport=null;importFile.value='';importFile.disabled=false;importPreview.disabled=true;importConfirm.disabled=true;importResult.replaceChildren()}
 importFile.addEventListener('change',()=>{importVersion++;importDoc=null;importCanCommit=false;pendingImport=null;importConfirm.disabled=true;importResult.replaceChildren();const file=importFile.files[0];importPreview.disabled=!file||file.size>1_900_000;if(file&&file.size>1_900_000)importResult.textContent='Файл слишком большой. Максимум — 1,9 МБ.'});
 importPreview.addEventListener('click',async()=>{
  const file=importFile.files[0],version=++importVersion;if(!file||file.size>1_900_000)return;
  importDoc=null;importCanCommit=false;pendingImport=null;importConfirm.disabled=true;importPreview.disabled=true;importFile.disabled=true;importResult.textContent='Проверка копии…';
  try{
   const doc=JSON.parse(await file.text());if(version!==importVersion)return;
   const data=await request('/admin-api/import-preview',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||''},body:JSON.stringify({export:doc})});
   if(version!==importVersion)return;importResult.replaceChildren();
   for(const m of data.matrices){const row=document.createElement('p');row.textContent=`${m.matrix==='start'?'Старт':'Масштаб'}: участников ${m.participants}. ${m.consistent?'Баланс, уровни и начисления совпадают.':`Найдены расхождения: ${m.mismatches.length}. Импорт недоступен.`}`;importResult.append(row)}
   importCanCommit=data.matrices.length===2&&data.matrices.every(m=>m.consistent);importDoc=importCanCommit?doc:null;importConfirm.disabled=!importCanCommit;
  }catch(error){if(version!==importVersion)return;importResult.textContent=error.status===401?'Сессия закончилась. Войдите снова.':error.status===400?'Не удалось проверить файл: неверный формат или данные.':error.status===413?'Файл слишком большой для отправки.':'Не удалось проверить файл. Проверьте соединение и формат JSON.';if(error.status===401)handleFailure(error)}
  finally{if(version===importVersion){importPreview.disabled=false;importFile.disabled=false}}
 });
 importConfirm.addEventListener('click',async()=>{
  if(!importCanCommit||!importDoc)return;
  if(!confirm('Создать две новые серверные матрицы и сохранить исходную копию в базе? Каталог не переносится, даты серверных событий будут датой импорта.'))return;
  const version=importVersion,body={export:importDoc};importConfirm.disabled=true;importPreview.disabled=true;importFile.disabled=true;document.querySelector('#admin-logout').disabled=true;importResult.textContent='Импорт…';
  try{
   pendingImport=requestKey(pendingImport,body);const result=await request('/admin-api/import',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf||'','Idempotency-Key':pendingImport.key},body:pendingImport.serial});
   if(version!==importVersion)return;resetImport();try{await showSummary();importResult.textContent=`Созданы две серверные матрицы. Номер импорта: ${result.import_id}.`}catch{importResult.textContent='Матрицы созданы, но обновить список не удалось. Обновите страницу.'}
  }catch(error){if(version!==importVersion)return;importResult.textContent=error.status===400?'Импорт отменён: копия уже импортирована или содержит расхождения.':error.status===401?'Сессия закончилась. Войдите снова.':'Не удалось получить ответ. Повторите то же действие, не меняя файл.';if(error.status===401)handleFailure(error);importConfirm.disabled=!importCanCommit;importPreview.disabled=false}
  finally{importFile.disabled=false;document.querySelector('#admin-logout').disabled=false}
 });
 async function loadAudit(reset){
  const before=reset?null:auditCursor,version=++auditVersion;if(!reset&&!before)return;
  auditMore.hidden=true;if(reset){auditCursor=null;auditList.hidden=false;auditList.replaceChildren();addRow(auditList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/audit${before?'?before='+encodeURIComponent(before):''}`);
   if(version!==auditVersion||!csrf)return;
   if(reset)auditList.replaceChildren();
   const labels={network_create:'Создана матрица',invite:'Добавлен виртуальный участник',product_create:'Добавлен продукт',product_update:'Изменён продукт',product_delete:'Удалён продукт',product_assign:'Продукт назначен',product_unassign:'Назначение снято',participant_rename:'Имя участника изменено'};
   if(reset&&!data.events.length)addRow(auditList,'Изменений пока нет','Здесь появятся действия из веб-кабинета.');
   for(const event of data.events){const details=[];if(event.network_id!==null)details.push(`матрица #${event.network_id}`);if(event.participant_id!==null)details.push(`участник #${event.participant_id}`);if(event.product_id!==null)details.push(`продукт #${event.product_id}`);if(event.level!==null)details.push(`сундук ${event.level}`);const date=new Date(event.created_at);const when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU');addRow(auditList,labels[event.action]||'Изменение',[event.actor,when,...details].filter(Boolean).join(' · '))}
   auditCursor=data.next_before;auditMore.hidden=auditCursor===null;
  }catch(error){if(version!==auditVersion)return;if(reset){auditList.replaceChildren();addRow(auditList,'Не удалось загрузить историю','Попробуйте ещё раз.')}else auditMore.hidden=false;throw error}
 }
 document.querySelector('#admin-audit-load').addEventListener('click',()=>loadAudit(true).catch(handleFailure));
 auditMore.addEventListener('click',()=>loadAudit(false).catch(handleFailure));
 function resetProductForm(){
  editingProductId=null;pendingProduct=null;productForm.reset();document.querySelector('#admin-product-heading').textContent='Добавить продукт';document.querySelector('#admin-product-save').textContent='Сохранить продукт';document.querySelector('#admin-product-cancel').hidden=true;
 }
 document.querySelector('#admin-product-cancel').addEventListener('click',resetProductForm);
 function refreshDraftPreview(){
  draftCount.textContent=`${draftBody.value.length} из 10 000 символов`;
  draftState.textContent=draftProductId===null?'':draftBody.value!==draftOriginal?'Есть несохранённые изменения':'Нет несохранённых изменений';
  draftPreviewTitle.textContent=document.querySelector('#admin-draft-title').textContent;
  draftPreviewBody.textContent=draftBody.value.trim()?draftBody.value:'Здесь появится текст материала.';refreshPublication();
 }
 function resetEditions(){
  editionsVersion++;editionReadVersion++;editionsCursor=null;selectedEdition=null;pendingRestore=null;editionRestore.disabled=true;editionsList.hidden=true;editionsList.replaceChildren();editionsMore.hidden=true;editionPreview.hidden=true;
  for(const id of ['#admin-edition-title','#admin-edition-description','#admin-edition-meta','#admin-edition-body'])document.querySelector(id).textContent='';
 }
 async function loadEditions(reset){
  const id=draftProductId,version=++editionsVersion,before=reset?null:editionsCursor;if(id===null||(!reset&&!before))return;
  editionsLoad.disabled=true;editionsMore.hidden=true;
  if(reset){editionsCursor=null;editionsList.hidden=false;editionsList.replaceChildren();addRow(editionsList,'Загрузка…','')}
  try{
   const data=await request(`/admin-api/products/${id}/versions${before?'?before='+encodeURIComponent(before):''}`);
   if(version!==editionsVersion||id!==draftProductId||!csrf)return;if(reset)editionsList.replaceChildren();
   if(reset&&!data.versions.length)addRow(editionsList,'Версий пока нет','Опубликованные копии появятся здесь.');
   for(const item of data.versions){const date=new Date(item.published_at),when=Number.isNaN(date.getTime())?'':date.toLocaleString('ru-RU'),row=document.createElement('div'),info=document.createElement('div'),title=document.createElement('strong'),meta=document.createElement('span'),button=document.createElement('button');row.className='admin-row admin-row-actions';title.textContent=`Версия ${item.revision}`;meta.textContent=when;info.append(title,meta);button.type='button';button.className='admin-inline-action';button.dataset.edition=String(item.revision);button.textContent='Посмотреть';row.append(info,button);editionsList.append(row)}
   editionsCursor=data.next_before;editionsMore.hidden=editionsCursor===null;
  }catch(error){if(version!==editionsVersion)return;if(reset){editionsList.replaceChildren();addRow(editionsList,'Не удалось загрузить версии','Попробуйте ещё раз.')}else editionsMore.hidden=false;handleFailure(error)}
  finally{if(version===editionsVersion)editionsLoad.disabled=draftProductId===null}
 }
 editionsLoad.addEventListener('click',()=>loadEditions(true));editionsMore.addEventListener('click',()=>loadEditions(false));
 editionsList.addEventListener('click',async e=>{
  const button=e.target.closest('[data-edition]');if(!button||draftProductId===null)return;
  const id=draftProductId,revision=Number(button.dataset.edition),version=++editionReadVersion;
  selectedEdition=null;editionRestore.disabled=true;editionPreview.hidden=false;document.querySelector('#admin-edition-title').textContent='Загрузка…';document.querySelector('#admin-edition-description').textContent='';document.querySelector('#admin-edition-meta').textContent='';document.querySelector('#admin-edition-body').textContent='';
  try{
   const data=await request(`/admin-api/products/${id}/versions/${revision}`);if(version!==editionReadVersion||id!==draftProductId||!csrf)return;
   selectedEdition=data;editionRestore.disabled=restoringVersion===draftVersion;document.querySelector('#admin-edition-title').textContent=`Версия ${data.revision} · ${data.title}`;document.querySelector('#admin-edition-description').textContent=data.description;document.querySelector('#admin-edition-meta').textContent=data.price===null?'Цена не указана':money(data.price);document.querySelector('#admin-edition-body').textContent=data.body;
  }catch(error){if(version!==editionReadVersion)return;editionPreview.hidden=true;document.querySelector('#admin-edition-title').textContent='';handleFailure(error)}
 });
 editionRestore.addEventListener('click',async()=>{
  const id=draftProductId,version=draftVersion,edition=selectedEdition,saveButton=draftForm.querySelector('button[type=submit]');
  if(id===null||!edition||restoringVersion===version||publishingVersion===version||withdrawingVersion===version||saveButton.disabled)return;
  if(!confirm(`Скопировать текст опубликованной версии ${edition.revision} в черновик? Текущий сохранённый и несохранённый текст черновика будет заменён. Название, описание, цена и опубликованная версия не изменятся.`))return;
  const body={product_id:id,version_revision:edition.revision,expected_draft_revision:draftRevision,expected_body_hash:edition.body_hash};
  restoringVersion=version;editionRestore.disabled=true;saveButton.disabled=true;draftBody.readOnly=true;refreshPublication();message.textContent='Восстановление черновика…';
  try{
   pendingRestore=requestKey(pendingRestore,body);const result=await request('/admin-api/product-draft-restore',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingRestore.key},body:pendingRestore.serial});
   if(version!==draftVersion||id!==draftProductId)return;
   pendingRestore=null;pendingDraft=null;draftRevision=result.revision;draftOriginal=edition.body;draftBody.value=edition.body;document.querySelector('#admin-draft-revision').textContent=`Версия ${result.revision}`;refreshDraftPreview();
   try{await showSummary();message.textContent='Текст скопирован в черновик. Опубликованная версия не изменилась.'}catch{message.textContent='Текст скопирован в черновик, но обновить список не удалось.'}
  }catch(error){if(version!==draftVersion)return;if(error.status===409){pendingRestore=null;message.textContent='Черновик изменился в другом окне. Сохраните несохранённый текст отдельно и загрузите сохранённую версию.'}else handleFailure(error)}
  finally{if(restoringVersion===version)restoringVersion=null;if(version===draftVersion){draftBody.readOnly=false;saveButton.disabled=false;editionRestore.disabled=!selectedEdition;refreshPublication()}}
 });
 function refreshPublication(){
  const p=publicationState?.published,current=publicationState?.current;
  publicationButton.disabled=!current||draftRevision<1||draftBody.value!==draftOriginal||publishingVersion===draftVersion||restoringVersion===draftVersion||withdrawingVersion===draftVersion;withdrawButton.disabled=!p||publicationState?.withdrawn||publishingVersion===draftVersion||restoringVersion===draftVersion||withdrawingVersion===draftVersion;editionsLoad.disabled=!current;
  if(!current){publicationStatus.textContent='';publicationDetails.hidden=true;return}
  const different=p&&(p.draft_revision!==draftRevision||p.title!==current.title||p.description!==current.description||p.price!==current.price||draftBody.value!==draftOriginal);
  publicationStatus.textContent=p?`Версия ${p.revision} · ${new Date(p.published_at).toLocaleString('ru-RU')}${publicationState.withdrawn?' · снята с публикации':''}${different?' · есть неопубликованные изменения':''}`:'Ещё не опубликовано';
  publicationDetails.hidden=!p;
  document.querySelector('#admin-publication-title').textContent=p?.title||'';
  document.querySelector('#admin-publication-description').textContent=p?.description||'';
  document.querySelector('#admin-publication-price').textContent=p?(p.price===null?'Цена не указана':money(p.price)):'';
  document.querySelector('#admin-publication-body').textContent=p?.body||'';
 }
 function clearPublication(){resetEditions();publicationState=null;pendingPublish=null;pendingWithdraw=null;publicationDetails.open=false;refreshPublication();document.querySelector('#admin-publication-title').textContent='';document.querySelector('#admin-publication-description').textContent='';document.querySelector('#admin-publication-price').textContent='';document.querySelector('#admin-publication-body').textContent=''}
 function clearDraftPreview(){draftPreview.hidden=true;draftPreviewToggle.setAttribute('aria-expanded','false');draftPreviewToggle.textContent='Предпросмотр';draftPreviewTitle.textContent='';draftPreviewBody.textContent='';draftCount.textContent='';draftState.textContent=''}
 draftBody.addEventListener('input',refreshDraftPreview);
 draftPreviewToggle.addEventListener('click',()=>{if(draftProductId===null)return;draftPreview.hidden=!draftPreview.hidden;draftPreviewToggle.setAttribute('aria-expanded',String(!draftPreview.hidden));draftPreviewToggle.textContent=draftPreview.hidden?'Предпросмотр':'Скрыть предпросмотр';if(!draftPreview.hidden)refreshDraftPreview()});
 function closeDraft(){draftVersion++;draftProductId=null;draftRevision=0;draftOriginal='';pendingDraft=null;draftBody.value='';draftBody.readOnly=false;draftForm.querySelector('button[type=submit]').disabled=false;clearPublication();document.querySelector('#admin-draft-title').textContent='';document.querySelector('#admin-draft-revision').textContent='';clearDraftPreview();draftEditor.hidden=true}
 async function openDraft(product){
  if(draftProductId!==null&&draftBody.value!==draftOriginal&&!confirm('Есть несохранённый текст. Загрузить другую сохранённую версию?'))return;
  const version=++draftVersion;draftEditor.hidden=false;draftProductId=null;pendingDraft=null;draftBody.value='';draftBody.readOnly=false;draftForm.querySelector('button[type=submit]').disabled=false;clearPublication();clearDraftPreview();document.querySelector('#admin-draft-title').textContent='Загрузка…';document.querySelector('#admin-draft-revision').textContent='';
  try{const [data,publication]=await Promise.all([request(`/admin-api/products/${product.id}/draft`),request(`/admin-api/products/${product.id}/publication`)]);if(version!==draftVersion)return;publicationState=publication;draftProductId=product.id;draftRevision=data.revision;draftOriginal=data.body;draftBody.value=data.body;document.querySelector('#admin-draft-title').textContent=product.title;document.querySelector('#admin-draft-revision').textContent=data.revision?`Версия ${data.revision}`:'Материал ещё не создан';refreshDraftPreview();draftEditor.scrollIntoView({behavior:'smooth',block:'start'})}
  catch(error){if(version!==draftVersion)return;closeDraft();handleFailure(error)}
 }
 document.querySelector('#admin-draft-close').addEventListener('click',()=>{if(draftBody.value!==draftOriginal&&!confirm('Закрыть без сохранения изменений?'))return;closeDraft()});
 document.querySelector('#admin-draft-reload').addEventListener('click',()=>{const product=summary?.products.find(p=>p.id===draftProductId);if(product)openDraft(product)});
 draftForm.addEventListener('submit',async e=>{
  e.preventDefault();if(draftProductId===null||restoringVersion===draftVersion)return;const button=draftForm.querySelector('button[type=submit]'),version=draftVersion,id=draftProductId;
  const body={product_id:id,body:draftBody.value,expected_revision:draftRevision};if(!body.body.trim()){message.textContent='Введите текст материала.';return}
  button.disabled=true;message.textContent='Сохранение материала…';
  try{pendingDraft=requestKey(pendingDraft,body);const saved=await request('/admin-api/product-draft',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingDraft.key},body:pendingDraft.serial});if(version!==draftVersion||id!==draftProductId)return;pendingDraft=null;draftRevision=saved.revision;draftOriginal=body.body;document.querySelector('#admin-draft-revision').textContent=`Версия ${saved.revision}`;refreshDraftPreview();try{await showSummary();message.textContent='Материал сохранён как черновик.'}catch{message.textContent='Материал сохранён, но обновить список не удалось. Обновите страницу.'}}
  catch(error){if(version!==draftVersion)return;if(error.status===409){pendingDraft=null;message.textContent='Материал изменился в другом окне. Скопируйте несохранённый текст и загрузите сохранённую версию.'}else handleFailure(error)}finally{button.disabled=false}
 });
 publicationButton.addEventListener('click',async()=>{
  if(draftProductId===null||!publicationState||!draftRevision||draftBody.value!==draftOriginal||publishingVersion===draftVersion||withdrawingVersion===draftVersion)return;
  const id=draftProductId,version=draftVersion,current=publicationState.current,published=publicationState.published,publishedBody=draftOriginal;
  const price=current.price===null?'цена не указана':money(current.price);
  if(!confirm(`Опубликовать сохранённый материал версии ${draftRevision} для продукта «${current.title}» (${price})? Существующая опубликованная копия будет заменена. Участникам она пока не выдаётся.`))return;
  const body={product_id:id,expected_draft_revision:draftRevision,expected_publication_revision:published?.revision||0,expected_product:current};
  publishingVersion=version;publicationButton.disabled=true;message.textContent='Публикация…';
  try{
   pendingPublish=requestKey(pendingPublish,body);
   const result=await request('/admin-api/product-publish',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingPublish.key},body:pendingPublish.serial});
   if(version!==draftVersion||id!==draftProductId)return;
   pendingPublish=null;resetEditions();publicationState.withdrawn=false;publicationState.published={...current,body:publishedBody,draft_revision:body.expected_draft_revision,revision:result.revision,published_at:result.published_at};refreshPublication();
   try{await showSummary();message.textContent='Версия опубликована в кабинете администратора. Участникам она пока недоступна.'}catch{message.textContent='Версия опубликована, но обновить список не удалось. Обновите страницу.'}
  }catch(error){if(version!==draftVersion)return;if(error.status===409){pendingPublish=null;message.textContent='Продукт или опубликованная версия изменились в другом окне. Сохраните несохранённый текст отдельно и загрузите сохранённую версию.'}else handleFailure(error)}finally{if(publishingVersion===version)publishingVersion=null;if(version===draftVersion)refreshPublication()}
 });
 withdrawButton.addEventListener('click',async()=>{
  const id=draftProductId,version=draftVersion,published=publicationState?.published;
  if(id===null||!published||publicationState.withdrawn||withdrawingVersion===version||publishingVersion===version||restoringVersion===version)return;
  if(!confirm(`Снять с публикации версию ${published.revision}? Новые виртуальные активации не будут получать эту опубликованную версию. Прошлые снимки и материалы сохранятся. Реальная выдача пока не подключена.`))return;
  const body={product_id:id,expected_publication_revision:published.revision};withdrawingVersion=version;refreshPublication();message.textContent='Снятие с публикации…';
  try{
   pendingWithdraw=requestKey(pendingWithdraw,body);await request('/admin-api/product-withdraw',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingWithdraw.key},body:pendingWithdraw.serial});
   if(version!==draftVersion||id!==draftProductId)return;pendingWithdraw=null;publicationState.withdrawn=true;refreshPublication();
   try{await showSummary();message.textContent='Публикация снята. Прошлые версии и снимки сохранены.'}catch{message.textContent='Публикация снята, но обновить список не удалось.'}
  }catch(error){if(version!==draftVersion)return;if(error.status===409){pendingWithdraw=null;message.textContent='Публикация изменилась в другом окне. Загрузите сохранённую версию и проверьте её статус.'}else handleFailure(error)}
  finally{if(withdrawingVersion===version)withdrawingVersion=null;if(version===draftVersion)refreshPublication()}
 });
 productList.addEventListener('click',async e=>{
  const material=e.target.closest('[data-draft]'),edit=e.target.closest('[data-edit]'),remove=e.target.closest('[data-delete]');
  if(material){const product=summary?.products.find(p=>p.id===Number(material.dataset.draft));if(product)await openDraft(product);return}
  if(edit){const product=summary?.products.find(p=>p.id===Number(edit.dataset.edit));if(!product)return;editingProductId=product.id;pendingProduct=null;
   productForm.elements.namedItem('title').value=product.title;productForm.elements.namedItem('description').value=product.description;productForm.elements.namedItem('price').value=product.price===null?'':String(product.price);
   document.querySelector('#admin-product-heading').textContent='Изменить продукт';document.querySelector('#admin-product-save').textContent='Сохранить изменения';document.querySelector('#admin-product-cancel').hidden=false;productForm.scrollIntoView({behavior:'smooth',block:'center'});productForm.elements.namedItem('title').focus();return}
  if(!remove)return;const product=summary?.products.find(p=>p.id===Number(remove.dataset.delete));if(!product||!confirm(`Удалить продукт «${product.title}»?${product.has_draft?' Его сохранённый материал также будет удалён.':''}${product.publication_revision?' Все опубликованные версии и их материалы также будут удалены, в том числе связанные с прошлыми виртуальными активациями.':''}${draftProductId===product.id&&draftBody.value!==draftOriginal?' Несохранённый текст будет потерян.':''}`))return;
  const body={product_id:product.id},action='delete:'+product.id;remove.disabled=true;message.textContent='Удаление…';
  try{const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);await request('/admin-api/products/delete',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});pendingActions.delete(action);if(editingProductId===product.id)resetProductForm();if(draftProductId===product.id)closeDraft();try{await showSummary();message.textContent='Продукт удалён.'}catch{message.textContent='Продукт удалён, но обновить список не удалось. Обновите страницу.'}}
  catch(error){handleFailure(error);remove.disabled=false}
 });
 assignmentList.addEventListener('click',async e=>{
  const button=e.target.closest('[data-unassign-network]');if(!button)return;
  const network=Number(button.dataset.unassignNetwork),level=Number(button.dataset.unassignLevel);
  if(!confirm(`Снять назначение продукта с сундука ${level}?`))return;
  const body={network_id:network,level,product_id:null},action=`unassign:${network}:${level}`;button.disabled=true;message.textContent='Сохранение…';
  try{const saved=requestKey(pendingActions.get(action),body);pendingActions.set(action,saved);await request('/admin-api/assignment',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':saved.key},body:saved.serial});pendingActions.delete(action);try{await showSummary();message.textContent='Назначение снято.'}catch{message.textContent='Назначение снято, но обновить список не удалось. Обновите страницу.'}}
  catch(error){handleFailure(error);button.disabled=false}
 });
 networkForm.addEventListener('submit',async e=>{
  e.preventDefault();const button=networkForm.querySelector('button');
  const body={matrix_type:networkForm.elements.namedItem('matrix_type').value,title:networkForm.elements.namedItem('title').value.trim(),root_name:networkForm.elements.namedItem('root_name').value.trim()};
  if(!body.title||!body.root_name){message.textContent='Укажите название и имя первого участника.';return}
  button.disabled=true;message.textContent='Создание матрицы…';
  try{pendingNetwork=requestKey(pendingNetwork,body);await request('/admin-api/networks',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingNetwork.key},body:pendingNetwork.serial});pendingNetwork=null;networkForm.reset();try{await showSummary();message.textContent='Виртуальная матрица создана на сервере.'}catch{message.textContent='Матрица создана, но обновить список не удалось. Обновите страницу.'}}
  catch(error){handleFailure(error)}finally{button.disabled=false}
 });
 productForm.addEventListener('submit',async e=>{
  e.preventDefault();const button=productForm.querySelector('button'),price=productForm.elements.namedItem('price').value;
  const body={title:productForm.elements.namedItem('title').value.trim(),description:productForm.elements.namedItem('description').value.trim(),price:price===''?null:Number(price)};
  if(editingProductId!==null)body.product_id=editingProductId;
  if(!body.title||!body.description){message.textContent='Заполните название и описание.';return}
  if(editingProductId!==null&&body.price!==null){
   const mismatches=summary.assignments.filter(a=>a.product_id===editingProductId).filter(a=>{const n=summary.networks.find(x=>x.id===a.network_id);return n&&summary.level_prices[n.matrix_type][a.level-1]!==body.price});
   if(mismatches.length&&!confirm(`Цена отличается от стоимости активации в ${mismatches.length} назначенных сундуках. Сохранить изменения?`))return;
  }
  button.disabled=true;message.textContent='Сохранение…';
  try{pendingProduct=requestKey(pendingProduct,body);await request(editingProductId===null?'/admin-api/products':'/admin-api/products/update',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingProduct.key},body:pendingProduct.serial});resetProductForm();try{await showSummary();message.textContent='Продукт сохранён на сервере.'}catch{message.textContent='Продукт сохранён, но обновить список не удалось. Обновите страницу.'}}
  catch(error){handleFailure(error)}finally{button.disabled=false}
 });
 const levelSelect=assignmentForm.elements.namedItem('level');
 for(let i=1;i<=12;i++){const option=document.createElement('option');option.value=String(i);option.textContent='Сундук '+String(i).padStart(2,'0');levelSelect.append(option)}
 assignmentForm.addEventListener('submit',async e=>{
  e.preventDefault();const button=assignmentForm.querySelector('button');
  const body={network_id:Number(assignmentForm.elements.namedItem('network').value),level:Number(levelSelect.value),product_id:Number(assignmentForm.elements.namedItem('product').value)};
  const network=summary?.networks.find(x=>x.id===body.network_id),product=summary?.products.find(x=>x.id===body.product_id);
  if(!network||!product){message.textContent='Выберите матрицу и продукт.';return}
  const cost=summary.level_prices[network.matrix_type][body.level-1];
  if(product.price!==null&&product.price!==cost&&!confirm(`Цена продукта ${money(product.price)} отличается от виртуальной стоимости активации ${money(cost)}. Всё равно назначить?`))return;
  button.disabled=true;message.textContent='Сохранение…';
  try{pendingAssignment=requestKey(pendingAssignment,body);await request('/admin-api/assignment',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf,'Idempotency-Key':pendingAssignment.key},body:pendingAssignment.serial});pendingAssignment=null;try{await showSummary();message.textContent='Продукт назначен сундуку.'}catch{message.textContent='Назначение сохранено, но обновить список не удалось. Обновите страницу.'}}
  catch(error){handleFailure(error)}finally{button.disabled=false}
 });
 window.addEventListener('beforeunload',e=>{if(hasUnsavedAdminChanges()){e.preventDefault();e.returnValue=''}});
 restore();
})();
