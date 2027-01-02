'use strict';
const $=id=>document.getElementById(id),money=v=>new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB'}).format(v/100);
const kinds={cold:['Холодная вода','м³'],hot:['Горячая вода','м³'],sewage:['Водоотведение','м³'],electricity:['Электричество','кВт·ч'],heat:['Отопление','Гкал'],gas:['Газ','м³'],maintenance:['Содержание жилья','м²'],capital:['Капремонт','м²'],waste:['Вывоз мусора','ед.'],other:['Другая услуга','ед.']};
const state={entries:[],invoices:[],demo:false,view:'upload',dataPage:0,checksPage:0,docsPage:0,profile:{sameHome:false,area:'',residents:'',meter:'unknown',transfer:'unknown',verification:'unknown'}};
const DRAFT='zhkh-draft-1';let draftReady=false,nextId=0,editingId=null,pendingReceipts=[];
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
function values(card){return Object.fromEntries([...card.querySelectorAll('[data-key]')].map(i=>[i.dataset.key,['kind','mode','rateBasis','title'].includes(i.dataset.key)?i.value:Zhkh.clean(i.value)]))}
function period(){return $('period').value}
function newEntry(data={}){const kind=data.kind||'cold';return {title:kinds[kind][0],unit:kinds[kind][1],id:String(++nextId),period:period(),sourceId:'manual',kind:'cold',mode:'quantity',quantity:'',rate:'',billed:'',correction:'0',factor:'1',rateBasis:'1',enabled:false,...data}}
function ensureManualRows(){for(const [kind,[title,unit]] of Object.entries(kinds))if(kind!=='other'&&!state.entries.some(r=>r.sourceId==='manual'&&r.period===period()&&r.kind===kind))state.entries.push(newEntry({kind,title,unit}))}
function displayedEntries(){const rows=state.entries.filter(r=>r.period===period());if(state.view==='manual')return rows.filter(r=>r.sourceId==='manual');return rows.some(r=>r.sourceId!=='manual')?rows.filter(r=>r.sourceId!=='manual'||r.enabled||r.kind==='other'):rows}
function switchView(view,fromHistory=false){if(!fromHistory&&view!==state.view)history.pushState({view},'');document.body.dataset.hasEntries=String(state.entries.some(r=>r.enabled));state.view=view;document.body.dataset.screen=view==='upload'?'welcome':'workspace';document.body.dataset.stage=view;document.body.dataset.docs=state.invoices.length?'yes':'none';document.querySelectorAll('.view').forEach(e=>e.hidden=e.id!=='view-'+(view==='manual'?'data':view));document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-current',b.dataset.view===view?'page':'false'));{const tabs=document.querySelector('.view-tabs'),tab=tabs.querySelector('[aria-current=page]');if(tab)tabs.scrollLeft=tab.offsetLeft-tabs.offsetLeft-(tabs.clientWidth-tab.offsetWidth)/2;}if(view==='data'||view==='manual')renderData();if(view==='result')renderResult();if(view==='documents')renderDocuments();window.scrollTo({top:0,behavior:'instant'});if(view!=='upload'){const h=document.querySelector('.view:not([hidden]) h1');if(h){h.tabIndex=-1;h.focus({preventScroll:true});}}}
const monthName=p=>new Date(p+'-01').toLocaleDateString('ru-RU',{month:'long',year:'numeric'}).replace(' г.','');
const ruFormula=f=>String(f).replace(/(\d)\.(\d)/g,'$1,$2');
function markInvalid(input){const t=Zhkh.clean(input.value),bad=t!==''&&!/^\d+([.,]\d+)?$/.test(t)&&!(input.dataset.key==='billed'&&/^-\d+([.,]\d+)?$/.test(t));if(bad)input.setAttribute('aria-invalid','true');else input.removeAttribute('aria-invalid');return bad}
// Частые причины расхождения: подсказываем, но сами ничего не меняем.
function rowAdvice(row){const c=Zhkh.calculate(row),filled=['quantity','rate','billed'].some(k=>String(row[k]??'').trim());
  if(!c.ok)return filled||row.mode!=='quantity'?{text:c.error}:null;
  if(row.kind==='gas'&&row.rateBasis!=='1000'&&c.billed){const t=Zhkh.calculate({...row,rateBasis:'1000'});if(t.ok&&!Zhkh.mismatch(t.difference))return {text:'Похоже, тариф указан за 1000 м³.',label:'Пересчитать',act(){row.rateBasis='1000';row.official=null;renderData();renderResult();scheduleTariffCheck();}};}
  if(row.kind==='hot'&&row.mode==='quantity'&&c.billed>c.expected*1.3&&c.expected>0)return {text:'Если в квитанции отдельно указан подогрев воды, его нужно добавить.',label:'Добавить подогрев',act(){editRow(row.id,'hot');}};
  if(c.billed&&c.expected&&(c.billed/c.expected>5||c.expected/c.billed>5))return {text:'Суммы отличаются в разы. Проверьте, нет ли опечатки в объёме или тарифе.'};
  if(row.mode!=='quantity'||Number(row.factor||1)!==1||Number(String(row.correction||0).replace(',','.'))!==0)return {text:'Расчёт: '+ruFormula(c.formula)};
  return null}
function showAdvice(host,row){host.replaceChildren();const a=rowAdvice(row);host.hidden=!a;if(!a)return;host.append(a.text);if(a.act){const b=node('button',a.label,'text-button');b.type='button';b.onclick=a.act;host.append(' ',b);}}
function invalidateReceipt(){$('receipt-review').dataset.applied='false';renderResult()}
function saveCard(card){const row=state.entries.find(r=>r.id===card.dataset.entryId);if(!row)return null;Object.assign(row,values(card));row.enabled=card.querySelector('[type=checkbox]').checked;row.official=card.dataset.official?JSON.parse(card.dataset.official):null;return row}
function updateReceiptRow(card){const row=saveCard(card);if(!row)return;const c=Zhkh.calculate(row);const quantityInput=card.querySelector('[data-key=quantity]');quantityInput.readOnly=['meter','norm'].includes(row.mode);if(quantityInput.readOnly){quantityInput.value=c.ok?String(c.quantity):'';quantityInput.title='Объём считается по показаниям или нормативу. Изменить: «Ещё»';quantityInput.onclick=()=>editRow(row.id);}const ground=ChargeGrounds.inspect(row,period());const {primary,reference:o}=ReceiptAnalysis.compare(row,period(),ground);const scope=card.querySelector('.calculation-scope');card.querySelectorAll('td>input[type=text]').forEach(markInvalid);const advice=card.querySelector('.row-advice');if(advice){if(row.enabled)showAdvice(advice,row);else advice.hidden=true;}if(scope)scope.textContent=!row.enabled||row.sourceId==='manual'?'':ground.expected!==undefined?'По основанию':o?.ok?'ГИС: '+row.official.rate+' ₽':'Тариф не подтверждён';for(const [key,value]of [['calculated',!row.enabled?'':primary.ok?money(primary.expected):'Нет данных'],['arithmetic',!row.enabled?'':primary.ok&&primary.billed!==null?money(primary.difference):'·'],['official',o?.ok?money(o.expected):'Не выбран'],['official-difference',o?.ok&&o.billed!==null?money(o.difference):'·']])card.querySelector('[data-result='+key+']').textContent=value;card.classList.toggle('inactive',!row.enabled);card.classList.toggle('needs-review',row.enabled&&(!c.ok||Zhkh.mismatch(c.difference)));card.querySelector('[data-result=arithmetic]').classList.toggle('mismatch',Boolean(primary.ok&&Zhkh.mismatch(primary.difference)));renderResult();updateOfficialSummary()}
function editRow(id,startMode){editingId=id;$('row-error').textContent='';const row=state.entries.find(r=>r.id===id);$('row-title').textContent=row.title||kinds[row.kind][0];$('row-fields').replaceChildren();const fields=[...(row.kind==='other'?[['title','Название услуги']]:[]),['mode','Как посчитать',[['quantity','Объём × тариф'],['meter','По счётчику'],['norm','По нормативу'],['hot','Вода + подогрев']]],['previous','Прошлые показания'],['current','Новые показания'],['residents','Сколько человек прописано'],['norm','Норматив на человека'],['coefficient','Повышающий коэффициент (1 или 1,5)'],['quantity','Объём или площадь'],['heatPerCube','Тепло на подогрев, Гкал на м³'],['heatRate','Тариф на тепло, ₽ за Гкал'],['rate','Тариф, ₽'],['rateBasis','Тариф за',[['1','1 м³'],['1000','1000 м³']]],['billed','Начислено в квитанции, ₽'],['correction','Перерасчёт, ₽ (можно с минусом)'],['factor','Повышающий коэффициент']];for(const[key,title,options]of fields){const label=node('label',title,'fld'),input=document.createElement(options?'select':'input');input.dataset.key=key;if(options)for(const[value,text]of options){const option=node('option',text);option.value=value;input.append(option)}else{input.type='text';input.inputMode=key==='title'?'text':'decimal'}input.value=row[key]??(key==='coefficient'?'1':'');label.append(input);$('row-fields').append(label)}function modeFields(){const mode=$('row-fields').querySelector('[data-key=mode]').value;for(const label of $('row-fields').children){const key=label.querySelector('[data-key]').dataset.key;label.hidden=(key==='rateBasis'&&row.kind!=='gas')||(['previous','current'].includes(key)&&mode!=='meter')||(['residents','norm','coefficient'].includes(key)&&mode!=='norm')||(['heatPerCube','heatRate'].includes(key)&&mode!=='hot')||(key==='quantity'&&['norm','meter'].includes(mode))||(key==='factor'&&mode==='norm'&&['','1'].includes(String(row.factor??'')))}}const modeSelect=$('row-fields').querySelector('[data-key=mode]');modeSelect.onchange=modeFields;if(startMode)modeSelect.value=startMode;modeFields();$('row-dialog').showModal();$('row-fields').querySelector('[data-key='+({meter:'previous',norm:'residents',hot:'heatPerCube'}[startMode]||(row.kind==='other'?'title':'mode'))+']').focus();$('row-delete').textContent=row.sourceId==='manual'&&row.kind!=='other'?'Очистить строку':'Удалить услугу'}
function reviewRow(row){const card=node('tr',undefined,'review-row');card.dataset.entryId=row.id;card.dataset.title=row.title||kinds[row.kind][0];card.dataset.unit=row.unit||kinds[row.kind][1];if(row.official)card.dataset.official=JSON.stringify(row.official);const service=node('td'),line=node('div',undefined,'service-name'),check=document.createElement('input');check.type='checkbox';check.checked=row.enabled;check.setAttribute('aria-label','Включить '+card.dataset.title);line.append(check);const select=document.createElement('select');select.dataset.key='kind';select.setAttribute('aria-label','Услуга');for(const[value,[label]]of Object.entries(kinds)){const o=node('option',value===row.kind?card.dataset.title:label);o.value=value;select.append(o)}select.value=row.kind;line.append(select);service.append(line,node('small',card.dataset.unit),node('small','По цифрам квитанции','calculation-scope'));const source=state.invoices.find(d=>d.id===row.sourceId);if(source)service.append(node('small',source.name,'row-source'));if(row.sourceId==='manual'&&['cold','hot','electricity','gas'].includes(row.kind)){const meter=node('button',row.mode==='meter'?'Показания: '+(row.previous||'?')+' → '+(row.current||'?'):'По счётчику','text-button meter-open');meter.type='button';meter.onclick=()=>editRow(row.id,'meter');const norm=node('button',row.mode==='norm'?'По нормативу: изменить':'По нормативу','text-button meter-open');norm.type='button';norm.onclick=()=>editRow(row.id,'norm');service.append(meter,norm);}const basis=document.createElement('input');basis.type='hidden';basis.dataset.key='rateBasis';basis.value=row.rateBasis||'1';service.append(basis,node('p','','row-advice'));card.append(service);check.onchange=()=>{invalidateReceipt();updateReceiptRow(card);editedReceipt()};select.onchange=()=>{row.kind=select.value;row.grounds=null;row.title=kinds[row.kind][0];row.unit=kinds[row.kind][1];if(row.kind!=='gas')row.rateBasis='1';row.official=null;invalidateReceipt();renderData();scheduleTariffCheck()};for(const[key,title]of [['quantity','Объем'],['rate','Тариф, ₽'],['billed','Начислено, ₽']]){const td=node('td');td.dataset.label=title;const input=document.createElement('input');input.type='text';input.inputMode='decimal';input.dataset.key=key;input.value=row[key]||'';input.setAttribute('aria-label',title+' · '+card.dataset.title);if(key==='quantity')td.dataset.label='Объем, '+card.dataset.unit;if(key==='rate')td.dataset.label='Тариф, ₽/'+(row.rateBasis==='1000'?'1000 ':'')+card.dataset.unit;input.oninput=()=>{check.checked=row.sourceId!=='manual'||row.kind==='other'||['meter','norm'].includes(row.mode)||[...card.querySelectorAll('td>input[type=text]')].some(i=>i.value.trim());invalidateReceipt();updateReceiptRow(card);editedReceipt()};td.append(input);card.append(td)}for(const name of ['calculated','arithmetic']){const td=node('td',undefined,'numeric');td.dataset.result=name;td.dataset.label=name==='calculated'?'По расчёту':'Разница';card.append(td)}const tariff=node('td'),choose=node('button',row.official?new Intl.NumberFormat('ru-RU',{maximumFractionDigits:6}).format(row.official.rate)+' ₽ · источник':'Выбрать','tariff-choose');choose.onclick=()=>Tariffs.open(card);tariff.append(choose);card.append(tariff);for(const name of ['official','official-difference']){const td=node('td',undefined,'numeric');td.dataset.result=name;card.append(td)}const more=node('td'),edit=node('button','Ещё','text-button');edit.title='Перерасчёт, норматив, показания счётчика';edit.setAttribute('aria-label','Ещё: перерасчёт, норматив, показания · '+card.dataset.title);edit.onclick=()=>editRow(row.id);more.append(edit);card.append(more);$('receipt-preview').append(card);updateReceiptRow(card)}
function pager(prefix,page,count,size,setter){const pages=Math.max(1,Math.ceil(count/size)),current=Math.min(page,pages-1);$(prefix+'-page').parentElement.hidden=pages===1;$(prefix+'-page').textContent=count?`${current*size+1}–${Math.min((current+1)*size,count)} из ${count}`:'Нет данных';$(prefix+'-prev').disabled=current===0;$(prefix+'-next').disabled=current===pages-1;$(prefix+'-prev').onclick=()=>setter(current-1);$(prefix+'-next').onclick=()=>setter(current+1);return current}
function renderData(){ensureManualRows();renderSource();const manual=state.view==='manual'||(!state.invoices.length&&!state.demo);$('data-title').textContent=manual?'Введите цифры из квитанции':'Услуги и цифры';$('data-note').textContent=manual?'Заполните только свои услуги: объём, тариф и сколько начислено. Остальные строки оставьте пустыми.':'Цифры из квитанции уже посчитаны. Здесь их можно исправить или добавить услугу.';const rows=displayedEntries(),size=Math.max(1,rows.length);state.dataPage=pager('data',state.dataPage,rows.length,size,p=>{state.dataPage=p;renderData()});$('receipt-preview').replaceChildren();rows.slice(state.dataPage*size,(state.dataPage+1)*size).forEach(reviewRow);updateOfficialSummary()}
function updateOfficialSummary(){const rows=state.entries.filter(r=>r.enabled&&r.period===period()),selected=rows.filter(r=>r.mode!=='hot'&&r.official&&r.official.month===period());$('official-summary').textContent=`Официальные ставки выбраны для ${selected.length} из ${rows.filter(r=>!['maintenance','capital','other'].includes(r.kind)).length} коммунальных услуг. Содержание жилья и капремонт имеют отдельные основания. Объемы и перерасчеты проверяются отдельно.`;const sources=$('official-sources');sources.hidden=!selected.length;sources.querySelector('div').replaceChildren();for(const row of selected){const o=row.official,p=node('p',`${row.title}: ${o.value}. ${o.supplier}. ${o.description}. ${o.act}. ${o.replacesPriceId?"Уточнение исходной ставки "+o.replacesPriceId:"Ставка "+o.priceId}. `),link=node('a','Первоисточник ставки от '+o.sourceDate);link.href=o.source;link.target='_blank';link.rel='noopener';p.append(link);sources.querySelector('div').append(p)}}
function analysis(){return ReceiptAnalysis.check(state.entries,state.invoices,state.profile,period())}
function renderResult(refreshRows=true){const r=analysis();const pending=Math.max(0,r.rows-r.officialCount-r.maintenanceCount);
  const uncertain=state.entries.filter(x=>x.enabled&&x.period===period()&&x.uncertain?.length).length;
  const warnings=r.checks.filter(c=>c.type==='warning').length;
  $('view-result').dataset.verified=String(r.rows>0&&!pending&&!uncertain&&r.compared===r.rows&&!warnings);
  $('coverage').textContent=(state.demo?'Учебный пример · ':'')+(r.rows?'Посчитано услуг: '+r.compared+' из '+r.rows+(r.eligible?' · официальный тариф найден: '+r.officialCount+' из '+r.eligible:''):'');const over=r.compared?r.primaryDifference:0;
  const gaps=r.rows-r.compared,lines=state.entries.filter(x=>x.enabled&&x.period===period()).map(x=>ReceiptAnalysis.compare(x,period()).primary).filter(c=>c.ok&&c.billed!==null&&Zhkh.mismatch(c.difference)),plus=lines.filter(c=>c.difference>0).reduce((a,c)=>a+c.difference,0),minus=lines.filter(c=>c.difference<0).reduce((a,c)=>a+c.difference,0);$('print-title').textContent='Проверка квитанции за '+monthName(period());
  $('verdict').textContent=!r.rows?'Добавьте цифры квитанции':gaps&&!r.compared?'Заполните объём, тариф и начисление':gaps&&!lines.length?'Заполнены не все строки: '+gaps+' без расчёта':uncertain?'Сверьте выделенные цифры с фрагментом':warnings?(plus&&minus?'Есть расхождения в '+lines.length+' строках':over>2?'Начислено на '+money(over)+' больше расчёта':over<-2?'Начислено на '+money(-over)+' меньше расчёта':'Есть расхождения'):pending?'Суммы посчитаны верно. Тариф не подтверждён':'По проверенным строкам расхождений нет';
  $('report-open').disabled=!r.rows;
  $('focus-difference').hidden=!warnings;
  $('total-label').textContent=r.compared&&gaps?'По расчёту, '+r.compared+' из '+r.rows:'По расчёту';
  $('source-date').textContent=Tariffs.archiveDate?.()||'дата неизвестна';
  $('total-billed').textContent=r.compared?money(r.billed):'Нет данных';$('total-calculated').textContent=r.compared?money(r.primaryExpected):'Нет данных';$('total-difference').textContent=r.compared?money(Math.abs(r.primaryDifference)):'Нет данных';$('difference-label').textContent=plus&&minus?'Где-то +'+money(plus)+', где-то −'+money(-minus)+'. В сумме':over>2?'В квитанции больше на':over<-2?'В квитанции меньше на':'Разница';$('comparison-scope').textContent=`Арифметика: ${r.compared} из ${r.rows} услуг. Официальные тарифы: ${r.officialCount?'сверено '+r.officialCount:'не сверены'}. `+(r.compared<r.rows?'В суммы ниже входят только строки с объемом, тарифом и начислением. Дополните остальные строки.':'Цена и условия показаны отдельно в каждой строке. Без подтверждения ставки используем тариф квитанции. Долг и пени не включены.');$('total-official').textContent=r.officialCount?money(r.officialDifference):'Не проверено';$('total-official').classList.toggle('pending',!r.officialCount);const checks=r.checks.length?r.checks:[{type:'missing',title:'Начните с квитанции или ручного ввода',detail:'Можно добавить несколько поставщиков и разные месяцы. Цифры распределятся по периодам.',action:'data'}];const checkSize=Math.max(1,checks.length);state.checksPage=pager('checks',state.checksPage,checks.length,checkSize,p=>{state.checksPage=p;renderResult()});$('checks').replaceChildren();$('extra-checks').replaceChildren();for(const c of checks.slice(state.checksPage*checkSize,state.checksPage*checkSize+checkSize)){const card=node('article',undefined,'check '+c.type),button=node('button',c.action==='grounds'?'Что проверено':c.action==='tariff'?'Условия сравнения':c.action==='profile'?'Уточнить данные':c.action==='consult'?'Что делать':'Посмотреть','text-button');button.onclick=()=>c.action==='grounds'?openGrounds():c.action==='tariff'?openBatch():c.action==='profile'?$('profile-dialog').showModal():c.action==='consult'?switchView('help'):c.action==='documents'?switchView('documents'):switchView('data');card.append(node('h2',c.title),node('p',c.detail),button);if(c.sourceUrl?.startsWith('https://')){const link=node('a','Первоисточник ↗','text-button');link.href=c.sourceUrl;link.target='_blank';link.rel='noopener';card.append(link)}$(c.type==='missing'&&c.action!=='data'?'extra-checks':'checks').append(card)}$('result-scope').textContent='Проверена арифметика по '+(state.invoices.length?'распознанным':'введенным')+' цифрам. Это не подтверждает правильность тарифа или фактический расход. Разница - повод запросить пояснение расчета.';if(refreshRows)renderResultRows();const questions=r.checks.filter(c=>c.type==='warning'&&!/: разница /.test(c.title)).map(c=>c.title),unproven=[];
  for(const row of state.entries.filter(x=>x.enabled&&x.period===period())){
    const {official,result,primary}=ReceiptAnalysis.compare(row,period());
    if(primary.ok&&primary.billed!==null&&Zhkh.mismatch(primary.difference))questions.push(row.title+': начислено '+money(primary.billed)+', по расчёту '+ruFormula(primary.formula)+' = '+money(primary.expected)+', разница '+money(primary.difference)+'. Прошу пояснить расчёт.');
    if(!official&&result.ok&&result.billed!==null&&!ChargeGrounds.inspect(row,period()).maintenanceChecked)
      unproven.push(row.title+' ('+ruFormula(row.rate)+' ₽)');
  }
  $('request').textContent=uncertain?'Перед подготовкой обращения сверьте выделенные цифры с квитанцией.':questions.length||unproven.length?(questions.length?'Прошу предоставить расшифровку начислений за '+monthName(period())+' по следующим позициям.\n'+questions.map((t,i)=>(i+1)+'. '+t).join('\n')+'\nПрошу указать объёмы, применённые тарифы, коэффициенты и перерасчёты.':'Вопрос по начислениям за '+monthName(period())+'.')+(unproven.length?'\nПрошу указать, каким документом установлены тарифы и с какой даты они действуют: '+unproven.join(', ')+'.':''):'Вопросов по заполненным строкам нет.';
  if($('report-dialog').open)$('report-content').textContent=reportText();
  saveDraft();
}
function reportText(){
  const r=analysis(),lines=['Проверка квитанции за '+monthName(period()),$('coverage').textContent,
    'Тарифная база ГИС ЖКХ от '+$('source-date').textContent,
    'Начислено по сравнимым строкам '+$('total-billed').textContent,
    'По расчёту '+$('total-calculated').textContent+' · разница '+(r.compared?money(r.primaryDifference):'Нет данных'),
    'Разница = начислено минус расчёт. До 2 копеек на строку считаем округлением. Долг и пени не включены.',''];
  for(const row of state.entries.filter(x=>x.enabled&&x.period===period())){
    const {primary:c,official,confirmed}=ReceiptAnalysis.compare(row,period());
    if(row.uncertain?.length)lines.push('Сверьте распознанные цифры с квитанцией.');
    lines.push(row.title+' · '+(confirmed?'подтверждённое основание':official?'ставка ГИС ЖКХ':'по данным квитанции'),
      c.ok?ruFormula(c.formula)+' = '+money(c.expected)+(c.billed===null?' · нет начисления':' · начислено '+money(c.billed)+' · разница '+money(c.difference)):c.error);
    if(official)lines.push([official.supplier,official.act,official.source].filter(Boolean).join(' · '));
  }
  lines.push('','Что стоит проверить');
  for(const check of r.checks)lines.push(check.title+' · '+check.detail);
  lines.push('','Черновик обращения',$('request').textContent);
  return lines.join('\n');
}
$('report-dialog').addEventListener('close',()=>{if(!$('report-dialog').open)$('report-content').replaceChildren();});
document.addEventListener('receipt-clear',()=>{$('report-dialog').close();$('report-content').replaceChildren();});
$('report-open').onclick=()=>{$('report-content').textContent=reportText();$('report-dialog').showModal();};
$('download-report').onclick=()=>{
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob(['\uFEFF',$('report-content').textContent],{type:'text/plain;charset=utf-8'}));
  link.download='ЖКХ-'+period()+'.txt';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
$('focus-difference').onclick=()=>{
  const first=$('result-rows').querySelector('.needs-review');
  if(first)first.scrollIntoView({block:'center'});else $('report-open').click();
};

function renderDocuments(){$('document-count').textContent=state.invoices.length;$('document-count').hidden=!state.invoices.length;state.docsPage=pager('docs',state.docsPage,state.invoices.length,4,p=>{state.docsPage=p;renderDocuments()});$('documents').replaceChildren();for(const doc of state.invoices.slice(state.docsPage*4,state.docsPage*4+4)){const card=node('article',undefined,'document-row'),label=node('label',doc.assumedPeriod?'Подтвердите месяц':'Месяц'),input=document.createElement('input');input.type='month';input.value=doc.period;input.onchange=()=>{if(!input.value)return;doc.period=input.value;doc.assumedPeriod=false;for(const row of state.entries.filter(r=>r.sourceId===doc.id)){row.period=doc.period;row.official=null;row.grounds=null}setPeriod(doc.period)};label.append(input);const text=node('button','Фрагмент','text-button');text.onclick=()=>openSource(doc);const remove=node('button','Удалить','text-button');remove.onclick=()=>{$('receipt-images').replaceChildren();$('receipt-text').textContent='';state.invoices=state.invoices.filter(d=>d.id!==doc.id);state.entries=state.entries.filter(r=>r.sourceId!==doc.id);invalidateReceipt();renderAll()};card.append(node('strong',doc.name),node('span',`Строк: ${state.entries.filter(r=>r.sourceId===doc.id).length}`),label,text,remove);$('documents').append(card)}if(!state.invoices.length)$('documents').append(node('p','Можно загрузить квитанции разных поставщиков и за другие месяцы.','note'))}
function scheduleTariffCheck(){if(typeof scheduleAutomaticTariffs==='function')scheduleAutomaticTariffs();}
function editedReceipt(){const feedback=$('edit-feedback');if(feedback)feedback.textContent='Расчёт обновлён. Сравниваем с суммой в колонке «Начислено».';if($('upload-status').dataset.move)offerManualMove();scheduleTariffCheck();}
function setPeriod(value){$('period').value=value;$('receipt-review').dataset.period=value;state.dataPage=0;state.checksPage=0;renderAll();scheduleTariffCheck()}
// Цифры ручного ввода привязаны к месяцу: при смене месяца форма пустеет, поэтому показываем, где они, и даём перенести.
function offerManualMove(){const status=$('upload-status'),to=period(),rows=state.entries.filter(r=>r.enabled&&r.sourceId==='manual'),from=[...new Set(rows.map(r=>r.period))];if(status.dataset.move){uploadStatus('');delete status.dataset.move}if(from.length!==1||from[0]===to||state.entries.some(r=>r.enabled&&r.period===to))return;const name=p=>new Date(p+'-01').toLocaleDateString('ru-RU',{month:'long',year:'numeric'}).replace(' г.','');uploadStatus(`За ${name(to)} цифр нет. Введённые цифры записаны на ${name(from[0])}.`);status.dataset.move='1';const move=node('button','Перенести их на '+name(to),'text-button');move.type='button';move.onclick=()=>{if(state.entries.some(r=>r.enabled&&r.period===to)){offerManualMove();return;}state.entries=state.entries.filter(r=>r.sourceId!=='manual'||r.period!==to);for(const row of rows){row.period=to;row.official=null;row.grounds=null}setPeriod(to);offerManualMove()};status.append(' ',move)}
function renderAll(){ensureManualRows();renderData();renderDocuments();renderResult()}
function readError(error){const t=String(error?.message||'');return /^[\x00-\x7F]*$/.test(t)?'файл повреждён или пустой. Скачайте квитанцию заново или сделайте фото':t.replace(/\.$/,'');}
// Одна квитанция в PDF и на фото: файлы разные, а услуги и суммы те же.
function findTwins(){const sums=d=>state.entries.filter(r=>r.sourceId===d.id&&r.billed).map(r=>Number(String(r.billed).replace(',','.')));return state.invoices.filter((d,i)=>{const mine=sums(d);return mine.length>1&&state.invoices.slice(0,i).some(e=>{if(e.period!==d.period)return false;const other=sums(e),hits=mine.filter(v=>{const k=other.indexOf(v);if(k<0)return false;other.splice(k,1);return true;}).length;return hits>1&&hits>=mine.length*.6;});});}
async function importFiles(files) {
  if (!files.length || $('receipt-file').disabled) return;
  if(!$('region').value){uploadStatus('Выберите регион над загрузкой. Он нужен для подбора официальных источников.');$('region').focus();return;}
  const job = ++receiptJob, queue=createReceiptQueue(job), tasks=[], reservedIds=new Set(state.invoices.map(d=>d.id));
  pendingReceipts=[];
  let added = 0, duplicates = 0, skipped = 0;
  const noRows = [], errors = [];
  const selected = [...files].slice(0, 10);
  $('cancel-upload').hidden = false;
  $('receipt-file').disabled = true;
  try {
    for (const [index, file] of selected.entries()) {
      if (job !== receiptJob) break;
      const fileNumber = index + 1;
      try {
        uploadStatus(`Файл ${fileNumber} из ${selected.length}. Выберите таблицу начислений`);
        if (file.size > 15 * 1024 * 1024) throw new Error('больше 15 МБ');
        const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
        if (!pdf && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('нужен JPG, PNG, WebP или PDF');
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        const id = Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2, '0')).join('');
        if (job !== receiptJob) break;
        if (reservedIds.has(id)) { duplicates++; continue; }reservedIds.add(id);
        $('crop-title').textContent=`Файл ${fileNumber} из ${selected.length}: выделите начисления`;
        const staged = pdf ? await readPdf(file, job, queue) : await readPhoto(file, job, queue);
        const task=Promise.resolve(staged.pending||staged).then(read=>{
        if (job !== receiptJob) return;
        if (read.skipped) { skipped++; return; }
        if (!read.text.trim()&&!read.previews?.length) throw new Error('нет читаемого текста');
        const parsed = Receipt.parse(read.text, read.pages);
        if (!parsed.rows.length) {
          pendingReceipts.push({id,name:'Квитанция '+fileNumber+' · ручной перенос',period:read.period||period(),text:read.text,previews:read.previews||[],facts:ReceiptAnalysis.facts(read.text)});
          noRows.push(fileNumber);
          return;
        }
        if (state.demo) {
          state.entries = [];
          state.demo = false;
        }
        const month = read.period || parsed.period || period();
        const assumedPeriod = Boolean(read.period && parsed.period && read.period !== parsed.period) || (!read.period && !parsed.period);
        state.invoices.push({id, name: 'Квитанция ' + (state.invoices.length + 1) + (pdf ? ' · PDF' : ' · фото'), period: month, assumedPeriod, metadata:read.metadata||[ReceiptContext.extract(read.text)], previews:read.previews||[], text: read.text, facts: ReceiptAnalysis.facts(read.text)});
        for (const row of parsed.rows) state.entries.push(newEntry({...row, sourceId: id, period: month, enabled: true}));
        added++;

        const suggestedRegion = Tariffs.regionForText(read.text);
        if (suggestedRegion && !$('region').value) {
          $('region').value = suggestedRegion;
          $('region').dispatchEvent(new Event('change'));
        }
        setPeriod(month);
        }).catch(error=>{if(job===receiptJob)errors.push(`Файл ${fileNumber}: ${readError(error)}`);});
        tasks.push(task);
      } catch (error) {
        if (job !== receiptJob) break;
        errors.push(`Файл ${fileNumber}: ${readError(error)}`);
      }
    }
    await Promise.allSettled(tasks);
  } finally {
    const ownsQueue=receiptQueue===queue;
    queue.close();
    if(ownsQueue){
      $('receipt-file').disabled = false;
      $('receipt-file').value = '';
      $('cancel-upload').hidden = true;
    }
    if (job === receiptJob) {
      renderAll();
      if (added) {
        setPeriod(state.invoices.map(d => d.period).sort().at(-1));
        switchView('result');
      }
      const status = [];
      if (added) status.push(`Добавлено: ${added}. Цифры перенесены, расчёт выполнен.`);
      if (noRows.length) status.push(`Не найдены строки начислений в файлах № ${noRows.join(', ')}. Выделите таблицу вместе с заголовками или перенесите цифры с фрагмента вручную.`);
      if (errors.length) status.push('Не прочитано. ' + errors.join('. ') + '.');
      if (duplicates) status.push(`Повторных файлов: ${duplicates}. Они уже добавлены, сумма не изменилась.`);
      if (skipped) status.push(`Пропущено: ${skipped}. В расчёт не вошло.`);
      if (files.length > selected.length) status.push('За раз читаем первые 10 файлов. Остальные добавьте следующей загрузкой.');
      const unsureMonth=state.invoices.slice(-added||state.invoices.length).find(d=>d.assumedPeriod);
      if(added&&unsureMonth)status.push(`Месяц в квитанции не найден, взят ${monthName(unsureMonth.period)}.`);
      const twins=findTwins();if(added&&twins.length)status.push(`${twins[0].name} похожа на уже добавленную: суммы совпадают и сейчас посчитаны дважды.`);
      uploadStatus(status.join(' '));
      if(added&&unsureMonth){const fix=node('button','Исправить месяц','text-button');fix.type='button';fix.onclick=()=>switchView('documents');$('upload-status').append(' ',fix);}
      if(added&&twins.length){const drop=node('button','Убрать повтор','text-button');drop.type='button';drop.onclick=()=>{state.invoices=state.invoices.filter(d=>d.id!==twins[0].id);state.entries=state.entries.filter(r=>r.sourceId!==twins[0].id);invalidateReceipt();renderAll();uploadStatus('Повтор убран, сумма пересчитана.');};$('upload-status').append(' ',drop);}
      if (noRows.length) {
        const retry = node('button', 'Выбрать квитанцию заново', 'text-button');
        retry.type = 'button';
        retry.onclick = () => $('receipt-file').click();
        $('upload-status').append(' ', retry);for(const doc of pendingReceipts){const manual=node('button','Внести строки: '+doc.name,'text-button');manual.onclick=()=>{if(state.invoices.some(d=>d.id===doc.id))return;if(state.demo){state.entries=[];state.demo=false;}state.invoices.push(doc);pendingReceipts=pendingReceipts.filter(d=>d.id!==doc.id);manual.disabled=true;setPeriod(doc.period);$('source-document').value=doc.id;switchView('data');$('source-add').click();$('source-review').open=true;};$('upload-status').append(' ',manual);}
      }
    }
  }
}
$('receipt-file').onclick=e=>{if(!$('region').value){e.preventDefault();uploadStatus('Сначала выберите регион над загрузкой.');$('region').focus();}};$('receipt-file').onchange=e=>importFiles(e.target.files);$('upload-more').onclick=()=>$('receipt-file').click();$('manual-start').onclick=()=>switchView('manual');$('home-open').onclick=()=>switchView('upload');$('cancel-upload').onclick=()=>{receiptJob++;cancelReceiptQueue();ReceiptCrop.cancel();if(receiptWorker){receiptWorker.terminate();receiptWorker=null}uploadStatus(state.invoices.length?'Чтение отменено. Уже добавленные квитанции сохранены.':'Чтение отменено.')};
for(const button of document.querySelectorAll('[data-view]'))button.onclick=()=>switchView(button.dataset.view);
$('period').onchange=()=>{if(period()){setPeriod(period());offerManualMove()}};$('result-details').onclick=()=>switchView('data');$('add-row').onclick=()=>{const row=newEntry({kind:'other',title:'Другая услуга',unit:'ед.'});state.entries.push(row);renderData();editRow(row.id)};
$('row-save').onclick=()=>{const row=state.entries.find(r=>r.id===editingId),draft=values($('row-fields'));if(draft.mode!=='quantity'){const c=Zhkh.calculate({...row,...draft});if(!c.ok){$('row-error').textContent=c.error;return;}}if('title' in draft&&!draft.title.trim())delete draft.title;Object.assign(row,draft);if(row.kind!=='gas')row.rateBasis='1';row.enabled=true;row.official=null;row.grounds=null;$('row-dialog').close();invalidateReceipt();renderData();editedReceipt()};$('row-fields').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();$('row-save').click();}};$('row-delete').onclick=()=>{state.entries=state.entries.filter(r=>r.id!==editingId);$('row-dialog').close();invalidateReceipt();renderData();scheduleTariffCheck();};$('row-tariff').onclick=()=>{$('row-save').click();if($('row-dialog').open)return;const card=[...document.querySelectorAll('.review-row')].find(c=>c.dataset.entryId===editingId);if(card)Tariffs.open(card)};
$('profile-open').onclick=()=>{$('same-home').checked=state.profile.sameHome;$('actual-area').value=state.profile.area;$('residents').value=state.profile.residents;$('meter').value=state.profile.meter;$('transfer').value=state.profile.transfer;$('verification').value=state.profile.verification;$('profile-dialog').showModal();};$('profile-form').onsubmit=e=>{e.preventDefault();state.profile={sameHome:$('same-home').checked,area:$('actual-area').value.replace(',','.'),residents:$('residents').value,meter:$('meter').value,transfer:$('transfer').value,verification:$('verification').value};$('profile-dialog').close();invalidateReceipt()};for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>$(button.dataset.close).close();
$('clear-all').onclick=()=>{if(!confirm('Удалить все загруженные квитанции и введенные данные? Восстановить их после очистки нельзя.'))return;receiptJob++;cancelReceiptQueue();ReceiptCrop.cancel();if(receiptWorker){receiptWorker.terminate();receiptWorker=null;}state.entries=[];state.invoices=[];pendingReceipts=[];$('entry-supplier').value='';$('receipt-images').replaceChildren();state.demo=false;state.profile={sameHome:false,area:'',residents:'',meter:'unknown',transfer:'unknown',verification:'unknown'};$('profile-form').reset();document.dispatchEvent(new Event('receipt-clear'));$('receipt-text').textContent='';$('row-fields').replaceChildren();editingId=null;renderAll();switchView('upload');uploadStatus('Данные очищены.')};$('example').onclick=()=>{if((state.invoices.length||state.entries.some(r=>r.enabled)||!$('cancel-upload').hidden)&&!state.demo&&!confirm('Открыть учебный пример? Текущие данные проверки будут очищены.'))return;if(!$('cancel-upload').hidden)$('cancel-upload').click();document.dispatchEvent(new Event('receipt-clear'));state.demo=true;pendingReceipts=[];$('receipt-images').replaceChildren();state.entries=[];state.invoices=[];state.profile={sameHome:false,area:'',residents:'',meter:'unknown',transfer:'unknown',verification:'unknown'};$('receipt-text').textContent='';$('period').value='2026-10';ensureManualRows();state.entries.push(newEntry({sourceId:'demo',title:'Холодная вода · пример',kind:'cold',unit:'м³',quantity:'8',rate:'48.41',billed:'407.28',enabled:true}),newEntry({sourceId:'demo',title:'Электричество · пример',kind:'electricity',unit:'кВт·ч',quantity:'180',rate:'6.3',billed:'1134',enabled:true}),newEntry({sourceId:'demo',title:'Содержание жилья · пример',kind:'maintenance',unit:'м²',quantity:'50',rate:'30.28',billed:'1514',enabled:true}));const region=[...$('region').options].find(o=>o.textContent==='Ярославская область');if(region){$('region').value=region.value;$('region').dispatchEvent(new Event('change'));}renderAll();switchView('result')};
$('print').onclick=()=>window.print();$('copy').onclick=async()=>{if(/^(?:Вопросов|Перед)/.test($('request').textContent)){$('copy-status').textContent=state.entries.some(r=>r.enabled&&r.period===period())?$('request').textContent:'Сначала заполните цифры квитанции.';return;}try{await navigator.clipboard.writeText($('request').textContent);$('copy-status').textContent='Вопросы скопированы. Проверьте текст перед отправкой.'}catch{$('copy-status').textContent='Откройте вопросы и скопируйте текст вручную.'}};$('theme').onclick=()=>{const html=document.documentElement,dark=html.dataset.theme?html.dataset.theme==='dark':matchMedia('(prefers-color-scheme:dark)').matches;html.dataset.theme=dark?'light':'dark'};
const contactText=$('contact-text').textContent.trim();$('telegram-contact').href='https://t.me/pyankov_vv?text='+encodeURIComponent(contactText);async function copyContact(){try{await navigator.clipboard.writeText(contactText);$('contact-status').textContent='Если поле Telegram пустое, вставьте скопированный текст.'}catch{$('contact-draft').open=true}}$('copy-contact').onclick=copyContact;$('consult').href=$('telegram-contact').href;
// Квитанция приходит за прошедший месяц, поэтому по умолчанию - предыдущий.
{const d=new Date();d.setDate(0);$('period').value=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')}
renderAll();Tariffs.init().catch(()=>{$('region').options[0].textContent='Справочник временно недоступен'}).then(restoreDraft);
window.addEventListener('popstate',e=>{const open=document.querySelector('dialog[open]');if(open)open.close();switchView(e.state?.view||'upload',true);});

document.addEventListener('tariff-region-change',()=>{for(const row of state.entries){row.official=null;row.grounds=null;};invalidateReceipt();renderData();scheduleTariffCheck()});

$('show-result').onclick=()=>{if(!state.entries.some(r=>r.enabled&&r.period===period())){uploadStatus('Впишите цифры хотя бы одной услуги, и мы всё посчитаем.');$('receipt-preview').querySelector('[data-key=quantity]')?.focus();return;}if(/^Впишите/.test($('upload-status').textContent))uploadStatus('');switchView('result');};

for(const id of ['conditions-open','data-conditions'])$(id).onclick=()=>$('conditions-dialog').showModal();
$('conditions-profile').onclick=()=>{$('conditions-dialog').close();$('profile-open').click();};
const dropZone=$('drop-zone');
for(const type of ['dragenter','dragover'])dropZone.addEventListener(type,event=>{event.preventDefault();dropZone.classList.add('dragging');});
for(const type of ['dragleave','drop'])dropZone.addEventListener(type,event=>{event.preventDefault();dropZone.classList.remove('dragging');});
dropZone.addEventListener('drop',event=>{if(event.dataTransfer?.files.length)importFiles(event.dataTransfer.files);});

function sourceImages(host,doc){host.replaceChildren();for(const src of doc.previews||[]){const image=document.createElement('img');image.src=src;image.alt='Выделенная таблица начислений';host.append(image);}}
function openSource(doc){$('source-zoom').value=100;$('receipt-text').textContent=doc.text;sourceImages($('receipt-images'),doc);$('text-dialog').showModal();}
function renderSource(){
  const docs=state.invoices.filter(d=>d.period===period()),select=$('source-document'),selected=select.value;
  $('source-review').hidden=!docs.length;select.replaceChildren();
  for(const doc of docs){const option=node('option',doc.name);option.value=doc.id;select.append(option);}
  if(docs.some(d=>d.id===selected))select.value=selected;
  const doc=docs.find(d=>d.id===select.value);if(!doc){$('source-images').replaceChildren();return;}
  sourceImages($('source-images'),doc);
  $('source-status').textContent=`Перенесено строк: ${state.entries.filter(r=>r.sourceId===doc.id).length}. Сравните каждую услугу, единицу, объем, тариф, начисление и перерасчет с фрагментом. Не найденную строку добавьте ниже.`;
}
$('source-document').onchange=renderSource;

$('source-add').onclick=()=>{const doc=state.invoices.find(d=>d.id===$('source-document').value);if(!doc)return;const row=newEntry({kind:'other',sourceId:doc.id,title:'Пропущенная услуга',enabled:true});state.entries.push(row);invalidateReceipt();renderData();$('receipt-preview').lastElementChild?.scrollIntoView({block:'nearest'});scheduleTariffCheck();};

$('source-open').onclick=()=>{const doc=state.invoices.find(d=>d.id===$('source-document').value);if(doc)openSource(doc);};
$('source-zoom').oninput=()=>{for(const image of $('receipt-images').children)image.style.width=$('source-zoom').value+'%';};

function renderResultRows(){
  const host=$('result-rows');host.replaceChildren();
  const head=node('div',undefined,'result-columns');head.setAttribute('role','row');
  for(const label of ['Услуга','Объём','Тариф, ₽','Начис­лено, ₽','Расчёт, ₽','Разница, ₽']){const cell=node('span',label);cell.setAttribute('role','columnheader');head.append(cell);}host.append(head);
  for(const row of state.entries.filter(r=>r.enabled&&r.period===period())){
    const card=node('article',undefined,'result-row'),service=node('div',undefined,'result-service'),fields=node('div',undefined,'result-fields');card.setAttribute('role','row');
    const source=state.invoices.find(d=>d.id===row.sourceId),title=node('strong',row.title);
    service.append(title,node('small',row.unit+(row.rateBasis==='1000'?' · тариф за 1000':'')));
    if(source?.previews?.length){const show=node('button','Фрагмент','text-button');show.title=source.name;show.onclick=()=>openSource(source);service.append(show);}
    const edit=node('button','Ещё','text-button');edit.title='Перерасчёт, норматив, показания счётчика';edit.setAttribute('aria-label','Ещё: перерасчёт, норматив, показания · '+row.title);edit.onclick=()=>editRow(row.id);service.append(edit);card.append(service);
    const calculated=node('span',undefined,'result-number'),difference=node('strong',undefined,'result-number'),formula=node('small',undefined,'row-formula'),status=node('small',undefined,'row-status'),reference=node('small',undefined,'row-reference');
    const refresh=()=>{
      const {primary:c,official,confirmed}=ReceiptAnalysis.compare(row,period());
      const adviceHost=card.querySelector('.row-advice');if(adviceHost)showAdvice(adviceHost,row);fields.querySelectorAll('input').forEach(markInvalid);
      const hint=!official&&row.suggested?.month===period()?row.suggested:null;
      card.classList.toggle('needs-review',!c.ok||c.billed===null||Zhkh.mismatch(c.difference));
            calculated.textContent=c.ok?money(c.expected).replace(/\s*₽$/,''):'Нет данных';
      formula.textContent=c.ok?(confirmed?'':official?(official.assumed?'Предварительно по ГИС: ':'По тарифу ГИС: '):'По квитанции: ')+c.formula:c.error;calculated.append(formula);calculated.title=formula.textContent;
      difference.textContent=c.ok&&c.billed!==null?money(c.difference).replace(/\s*₽$/,''):'Не сравнили';
      status.textContent=!c.ok?'Дополните цифры':c.billed===null?'Введите начисление':Zhkh.mismatch(c.difference)?'Есть расхождение':official?(official.assumed?'Условия не подтверждены':'Условия установлены'):confirmed?'Основание подтверждено':(c.difference?'Сходится с точностью до округления':'Арифметика верна');difference.append(status);
      difference.classList.toggle('mismatch',Zhkh.mismatch(c.difference));difference.classList.toggle('matched',Boolean(official&&!official.assumed&&c.ok&&c.billed!==null&&!Zhkh.mismatch(c.difference)));
      reference.replaceChildren();
      if(official){const rateEqual=Math.abs(Number(String(row.rate).replace(',','.'))-Number(official.rate))<0.000001;const link=node('a',(rateEqual?'Цена совпала: ':'Цена отличается: ')+official.rate+' ₽');link.title=official.supplier+' · '+official.act;link.href=official.source;link.target='_blank';link.rel='noopener';reference.append(link);}
      else if(confirmed)reference.textContent='Основание подтверждено';else if(hint)reference.textContent='Предположительно '+hint.rate+' ₽ · в расчёт не входит';
      else reference.textContent=['maintenance','capital','other'].includes(row.kind)?'Основание ставки не найдено':'Ставка не найдена';
      reference.title=official?[official.supplier,official.act,official.description].filter(Boolean).join('. '):'Проверена только арифметика. В подключённых данных нет подтверждения ставки. Это ограничение проверки, а не ошибка начисления. Документы искать не требуется.';
    };card.refreshResult=refresh;
    for(const [key,label] of [['quantity','Объём, '+row.unit],['rate','Тариф, ₽'],['billed','Начислено, ₽']]){
      const field=node('label',undefined,'fld'),input=document.createElement('input');input.type='text';input.inputMode='decimal';input.value=row[key]??'';input.dataset.key=key;input.placeholder='—';input.setAttribute('aria-label',label+' · '+row.title);
      if(key==='quantity'&&['meter','norm'].includes(row.mode)){input.readOnly=true;const c=Zhkh.calculate(row);input.value=c.ok?c.quantity:'';}
      if(row.uncertain?.includes(key)){
        input.classList.add('check-digit');input.title='Неуверенное распознавание. Сверьте с фрагментом.';
        input.setAttribute('aria-description',input.title);
      }
      input.oninput=()=>{
        row[key]=Zhkh.clean(input.value);
        if(row.uncertain){row.uncertain=row.uncertain.filter(k=>k!==key);input.classList.remove('check-digit');input.removeAttribute('title');input.removeAttribute('aria-description');}
        renderResult(false);refresh();editedReceipt();
      };field.append(input);if(key==='rate')field.append(reference);fields.append(field);
    }
    const advice=node('p','','row-advice');card.append(fields,calculated,difference,advice);refresh();
    const correction=Number(String(row.correction??'').replace(',','.'));if(correction)service.append(node('small','Перерасчёт '+money(correction*100)));
    host.append(card);
  }
}

document.addEventListener('tariff-region-change',async()=>{
  const file=$('region').value;if(file&&/^(Сначала выберите|Выберите регион)/.test($('upload-status').textContent))uploadStatus('');$('entry-providers').replaceChildren();$('entry-supplier').value='';
  if(!file||file.startsWith('norm:'))return;
  try{const records=await Tariffs.regionData(file);if(file!==$('region').value)return;for(const name of [...new Set(records.map(r=>r.supplier).filter(Boolean))].sort()){const option=document.createElement('option');option.value=name;option.label=shortSupplier(name);$('entry-providers').append(option);}}catch{ /* Manual organisation entry remains available. */ }
});

document.addEventListener('automatic-tariffs-result',()=>{for(const card of $('result-rows').querySelectorAll('article'))card.refreshResult?.();});

document.addEventListener('automatic-tariffs-result',()=>{if(!['manual','data'].includes(state.view))return;for(const card of $('receipt-preview').children){const row=state.entries.find(r=>r.id===card.dataset.entryId);if(!row?.enabled)continue;if(row.official)card.dataset.official=JSON.stringify(row.official);else delete card.dataset.official;updateReceiptRow(card);}});
$('show-request').onclick=()=>{$('report-dialog').close();switchView('help');$('request').closest('details').open=true;$('request').scrollIntoView({block:'center'});};

// Черновик живёт только в этой вкладке (sessionStorage): обновление страницы не стирает цифры, закрытие вкладки стирает.
// Фото, текст квитанции и имя файла в черновик не попадают.
function saveDraft(){
  if(!draftReady)return;
  try{
    if(state.demo||!state.entries.some(r=>r.enabled)){sessionStorage.removeItem(DRAFT);return;}
    sessionStorage.setItem(DRAFT,JSON.stringify({
      entries:state.entries.filter(r=>r.enabled).map(({suggested,...r})=>r),
      invoices:state.invoices.map(({id,name,period,assumedPeriod,facts})=>({id,name,period,assumedPeriod,facts})),
      profile:state.profile,period:period(),view:state.view,region:$('region').value,supplier:$('entry-supplier').value,context:batchContext}));
  }catch{ /* Хранилище закрыто настройками браузера: работаем как раньше, в памяти. */ }
}
function restoreDraft(){
  let draft=null;try{draft=JSON.parse(sessionStorage.getItem(DRAFT));}catch{ /* Испорченный черновик не восстанавливаем. */ }
  draftReady=true;
  if(!Array.isArray(draft?.entries)||!draft.entries.length||state.entries.some(r=>r.enabled)||!$('cancel-upload').hidden)return;
  if([...$('region').options].some(o=>o.value===draft.region)&&draft.region){$('region').value=draft.region;$('region').dispatchEvent(new Event('change'));}
  state.entries=draft.entries.map(r=>({...newEntry(),...r,id:String(++nextId)}));
  state.invoices=(draft.invoices||[]).map(d=>({...d,text:'',previews:[],metadata:[]}));
  state.profile={...state.profile,...draft.profile};
  $('entry-supplier').value=draft.supplier||'';batchContext=draft.context||{};contextMonth=draft.period;
  setPeriod(draft.period);switchView(draft.view==='upload'?'result':draft.view);
  uploadStatus('Вернули ваши цифры после обновления страницы.');
}

for(const dialog of document.querySelectorAll('dialog')){const title=dialog.querySelector('h2');if(title&&!dialog.hasAttribute('aria-labelledby')&&!dialog.hasAttribute('aria-label')){title.id=title.id||dialog.id+'-title';dialog.setAttribute('aria-labelledby',title.id);}}
