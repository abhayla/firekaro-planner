// Checks the built trial in a real browser: every state that produced a fault in review, at four widths.
// Run with `npm run check:trial`. Made-up figures only.
const path=require('path'),fs=require('fs'),os=require('os');
const {chromium}=require('playwright');
const URL_='file://'+path.resolve(__dirname,'../../../dist-trial/index.html');
const OUT=path.join(os.tmpdir(),'trial-check');fs.mkdirSync(OUT,{recursive:true});
const T0={age:'32',targetAge:'50',income:'120000',spend:'60000',market:'1000000',safe:'500000',sip:'30000'};
const CASES={t0:{},zero:{market:'0',safe:'0',sip:'0'},over:{income:'50000',spend:'80000',sip:'10000'},noinv:{sip:'0'},couple:{partner:true,spouseCorpus:'800000',income:'200000'},able:{age:'45',targetAge:'55',income:'120000',market:'100000000',safe:'20000000'},near:{age:'59',targetAge:'60'},young:{age:'22',targetAge:'40',income:'25000',spend:'20000',market:'0',safe:'0',sip:'3000'},kids:{kids:'2',kidsAge:'3',education:'6000000',wedding:'3000000',emi:'30000',loanYearsLeft:'12'},huge:{market:'5000000000'},
// Each of these once showed a wrong or self-contradicting screen.
overNoInvest:{income:'25000',spend:'30000',sip:'0'},overSaved:{income:'25000',spend:'30000',market:'10000000',safe:'0',sip:'0'},overNoPf:{income:'100000',spend:'90000',sip:'40000',noPf:true},overPf:{income:'100000',spend:'90000',sip:'40000'},
evenPay:{income:'50000',spend:'50000',market:'1500000',safe:'0',sip:'0'},bigGoals:{income:'250000',sip:'90000',kids:'1',kidsAge:'1',education:'30000000',wedding:'10000000'},
blankPartner:{partner:true},before:{age:'44',targetAge:'45'},lockedMost:{market:'0',safe:'120000000'},longLoan:{age:'30',targetAge:'55',income:'150000',spend:'40000',emi:'90000',loanYearsLeft:'25',market:'500000',safe:'500000',sip:'15000'}};
// A new real fault gets a case above or a rule below in the same change that fixes it.
const BAD=/\$\{|\{\{|\bNaN\b|undefined|\[object|Infinity|\bnull\b|₹(?![\d])|₹-|e\+/;
const sizes=process.argv[2]?[process.argv[2].split('x').map(Number)]:[[390,844],[820,1180],[1280,800],[320,640]];
// A figure the app offers must give what it promises when typed back.
async function typeBack(p,tag,fail){
 const open=p.locator('button.row:visible:has-text("If work stopped today")').first();if(!await open.count())return;
 await open.click();const sheet=p.locator('.sheet'),box=sheet.locator('input[name=trySpend]');
 const full=s=>{const m=s.match(/([\d,.]+)\s*(Cr|L)?/);return Math.round(parseFloat(m[1].replace(/,/g,''))*(m[2]==='Cr'?1e7:m[2]==='L'?1e5:1))};
 const text=(await sheet.innerText()).replace(/\s+/g,' ');
 for(const [what,re] of [['About',/[Aa]bout ₹\s?([\d,.]+\s?(?:Cr|L)?) a month after tax/],['Up to',/Up to ₹\s?([\d,.]+\s?(?:Cr|L)?) a month/]]){
  const m=text.match(re);if(!m||!await box.count())continue;await box.fill(String(full(m[1])));const now=(await sheet.innerText()).replace(/\s+/g,' ');
  if(!/Spending ₹\s?[\d,.]+\s?(?:Cr|L)? a month lasts until/.test(now))fail.push(`${tag} stop today: "${what} ${m[1]}" typed back does not last`)}
 await p.keyboard.press('Escape');
}
// Until they fix the spending figure, left-over money is spending; after, it is not counted at all.
async function spendLine(p,fail){
 await p.goto(URL_);await p.evaluate(()=>localStorage.clear());await p.reload();await p.click('text=Start with my numbers');
 const v={age:'32',targetAge:'50',income:'150000',spend:'60000',market:'5000000',safe:'0',sip:'30000'};
 for(let q=1;q<=3;q++){await p.waitForSelector(`text=${q} of 3`);if(q===2)await p.locator('input[name=pf]').first().check();for(const el of await p.locator('input[name]:not([type=radio])').all())await el.fill(v[await el.getAttribute('name')]??'');await p.click(".btn");await p.waitForTimeout(40);if(q===2&&await p.locator("text=2 of 3").count())await p.click(".btn")}
 const age=async()=>+((await p.locator('.wrap').innerText()).match(/\n(\d\d)\n/)||[])[1];await p.waitForSelector('nav');const before=await age();
 await p.locator('button.row:visible:has-text("you need")').first().click();await p.locator('.sheet button:has-text("Change")').click();await p.locator('input[name=spendFix]').fill('60000');await p.click('text=Use this');
 if(!/not counted as invested/.test(await p.locator('.sheet').innerText()))fail.push('spending changed: left-over not named');
 await p.keyboard.press('Escape');const after=await age();if(!(after<before))fail.push(`spending changed down: age ${before} then ${after}`);
 await p.reload();await p.waitForSelector('nav');if(await age()!==after)fail.push('spending changed: lost on reload');
}
// Letters and minus signs are refused, with the error alone.
async function typos(p,fail){
 await p.goto(URL_);await p.click('text=Start with my numbers');
 // No pay coming in is refused with a reason.
 await p.locator('input[name=age]').fill('32');await p.locator('input[name=targetAge]').fill('50');await p.click('.btn');await p.locator('input[name=pf]').first().check();await p.locator('input[name=income]').fill('0');await p.locator('input[name=spend]').fill('10000');await p.locator('input[name=sip]').fill('0');await p.click('.btn');await p.waitForTimeout(40);
 if(!/cannot work out an age/.test(await p.locator('.wrap').innerText()))fail.push('no pay: accepted without a reason');

 // A loan without the years left is refused, never guessed.
 await p.goto(URL_);await p.reload();await p.click('text=Start with my numbers');
 await p.locator('input[name=age]').fill('32');await p.locator('input[name=targetAge]').fill('50');await p.click('.btn');await p.locator('input[name=pf]').first().check();await p.locator('input[name=income]').fill('120000');await p.locator('input[name=sip]').fill('0');
 await p.locator('input[name=spend]').fill('60000');await p.locator('input[name=emi]').fill('30000');await p.click('.btn');await p.waitForTimeout(40);
 if(!/years left/i.test(await p.locator('[role=alert]:visible').allInnerTexts().then(a=>a.join(' '))))fail.push('loan without years left: accepted or no error');
 await p.goto(URL_);await p.reload();await p.click('text=Start with my numbers');
 for(const bad of ['abc','-5','32.5']){await p.locator('input[name=age]').fill(bad);await p.locator('input[name=targetAge]').fill('50');await p.click('.btn');await p.waitForTimeout(40);
  const t=(await p.locator('.wrap').innerText()).replace(/\s+/g,' ');if(!/1 of 3/.test(t))return fail.push(`typo "${bad}" accepted as age`);if(!await p.locator('[role=alert]:visible').count())fail.push(`typo "${bad}": no error shown`)}
}
(async()=>{const b=await chromium.launch({...(fs.existsSync('/opt/pw-browsers/chromium')?{executablePath:'/opt/pw-browsers/chromium'}:{})});const fail=[];const report=[];let views=0;
for(const [w,h] of sizes)for(const [name,patch] of [['family',null],...Object.entries(CASES)]){
 const c=await b.newContext({viewport:{width:w,height:h}}),p=await c.newPage(),tag=`${w} ${name}`;p.on('pageerror',e=>fail.push(tag+' '+e.message));p.on('console',m=>m.type()==='error'&&fail.push(tag+' console '+m.text()));
 const shot=async s=>{if(w!==320)await p.screenshot({path:path.join(OUT,`${w}-${name}-${s}.png`)})};
 const read=async where=>{views++;const loc=await p.locator('.sheet').count()?'.sheet':'.wrap';const t=(await p.locator(loc).innerText()).replace(/\s+/g,' ');const m=t.replace((where.startsWith('q')||where.includes('sheet'))?/₹\s/g:/$^/,'').match(BAD);if(m)fail.push(`${tag} ${where}: "${m[0]}" in ${t.slice(Math.max(0,m.index-40),m.index+30)}`);
  const g=await p.evaluate(()=>{const o=document.documentElement.scrollWidth>innerWidth;const vis=e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed';const small=[...document.querySelectorAll('button')].filter(vis).filter(e=>{const r=e.getBoundingClientRect();return r.width<43.5||r.height<43.5}).map(e=>e.textContent.trim().slice(0,20));
   const nav=document.querySelector('nav');const btn=[...document.querySelectorAll('.btn')].filter(vis)[0];const below=btn?btn.getBoundingClientRect().bottom>(nav&&innerWidth<1100?nav.getBoundingClientRect().top:innerHeight):false;const pic=Math.max(0,...[...document.querySelectorAll('.pic,.donut,.bars,.stops')].filter(vis).map(e=>e.getBoundingClientRect().height));const box=e=>e.getBoundingClientRect();const warn=Math.max(0,...[...document.querySelectorAll('.warn')].filter(vis).map(e=>box(e).width));
   const h=[...document.querySelectorAll('.wrap .col h1')].filter(vis)[0];const off=h&&btn&&innerWidth>=1100&&!document.querySelector('.sheet')?Math.abs(box(btn).left-box(h.closest('.col')).left):0;return {o,small,below,pic,warn,off}});
  const rule=(bad,msg)=>bad&&fail.push(`${tag} ${where}: ${msg}`);
  rule(w>=700&&g.warn>401,'warning box over 400px wide');rule(g.off>2,'main button out of line with the column');
  rule(/₹0 short/.test(t),'"₹0 short"');rule(/comes home/.test(t)&&/is still counted/.test(t),'says PF is counted and not counted while overspending');
  rule(/Not yet/.test(t)&&/to spare/.test(t)&&/comes home/.test(t),'money to spare while no age can be shown');
  if(g.o)fail.push(`${tag} ${where}: sideways scroll`);if(g.small.length)fail.push(`${tag} ${where}: small target ${g.small}`);return {t,g}};
 const screen=async s=>{const {t,g}=await read(s);await shot(s);
  if(['plan','own','goals','retire'].includes(s)&&w>=700){const z=await p.evaluate(()=>{const main=document.querySelector('main');const cols=[...main.children].filter(c=>c.classList.contains('col')&&c.getClientRects().length).map(c=>{const k=[...c.children].map(e=>e.getBoundingClientRect()).filter(r=>r.height);return [Math.min(...k.map(r=>r.top)),Math.max(...k.map(r=>r.bottom))]});return {width:main.getBoundingClientRect().width,cols}});
   if(w<1100&&(z.width<560||z.width>760))fail.push(`${tag} ${s}: content ${Math.round(z.width)}px wide on a tablet`);
   if(w>=1100){if(z.cols.length!==2)fail.push(`${tag} ${s}: ${z.cols.length} columns on a laptop`);else{if(Math.abs(z.cols[0][0]-z.cols[1][0])>16)fail.push(`${tag} ${s}: column tops differ`);if(Math.abs(z.cols[0][1]-z.cols[1][1])>200)fail.push(`${tag} ${s}: one column leaves over 200px blank`)}}}const words=t.split(' ').filter(x=>/[A-Za-z0-9]/.test(x)).length;if(w===390)report.push(`${name} ${s} words ${words} btnBelow ${g.below} pic ${Math.round(g.pic)}: ${t}`);const count=t.replace(/\bBack\b|\b\d of \d\b/g,'').split(' ').filter(x=>/[A-Za-z0-9]/.test(x)).length;
  const limit=s==='plan'?85:/^q/.test(s)?80:s==='retire'?70:0;if(w===390&&limit&&count>limit)fail.push(`${tag} ${s}: ${count} words, limit ${limit}`);
  if(s==='plan'){const m=t.match(/₹\s?\d[\d.,]*/g)||[];if(m.length>1)fail.push(`${tag} plan: ${m.length} money figures`);if(!/ if /.test(t))fail.push(`${tag} plan: headline states no condition`)}
  if((s==='plan'||s==='retire')&&g.pic<(w>=700?240:w>320?160:1))fail.push(`${tag} ${s}: picture ${Math.round(g.pic)}px`);
  if(g.below&&w>320&&(s==='plan'||s==='retire'))fail.push(`${tag} ${s}: main button below first view`);
  const rows=p.locator('.wrap button:visible.row, .wrap button:visible.warn, .wrap button:visible.pill:has-text("Your numbers"), .wrap main > .col button:visible.link');const n=s==='first'||/^q/.test(s)?0:await rows.count();for(let i=0;i<n;i++){await rows.nth(i).click();if(await p.locator('.sheet').count()){const r=await read(s+' sheet'+i);if(w===390&&name!=='zero')report.push(`${name} ${s} sheet: ${r.t}`);await p.keyboard.press('Escape');if(await p.locator('.sheet').count()){fail.push(`${tag} ${s} sheet does not close on Esc`);await p.click('.sheet >> text=Close')}}}return t};
 await p.goto(URL_);await screen('first');
 if(!patch)await p.click('text=See a made-up family');
 else{await p.click('text=Start with my numbers');const v={...T0,...patch};for(let q=1;q<=3;q++){await p.waitForSelector(`text=${q} of 3`,{timeout:8000}).catch(async()=>{throw new Error(`${tag} stuck before step ${q}: ${(await p.locator('.wrap').innerText()).replace(/\s+/g,' ')}`)});if(q===2&&!v.noPf)await p.check('input[name=pf][value="true"]').catch(async()=>p.locator('input[name=pf]').first().check());if(q===2&&v.noPf)await p.locator('input[name=pf]').nth(1).check();if(q===1&&v.partner)await p.check('text=Include my partner');for(const el of await p.locator('input[name]:not([type=radio])').all()){const k=await el.getAttribute('name');await el.fill(v[k]??'')}if(name==='t0')await screen('q'+q);else await read('q'+q);await p.click(".btn");await p.waitForTimeout(40);if(q===2&&await p.locator("text=2 of 3").count())await p.click(".btn")}}
 await p.waitForSelector('nav');const plan=await screen('plan');
 const age=(plan.match(/could stop working (?:at )?(\d+|Now)/)||[])[1];report.length&&w===390&&report.push(`${name} AGE ${age}`);
 for(const [s,label] of (patch?[['own','What you own'],['goals','Goals'],['retire','Can you stop?']]:[['own','What they own'],['goals','Goals'],['retire','Can Rohit stop?']])){await p.click(`nav >> text=${label}`);await screen(s)}
 const sl=p.locator('input[type=range]'),lo=+await sl.getAttribute('min'),hi=+await sl.getAttribute('max');let first=null,prev=null,line=[];
 for(let a=lo;a<=hi;a++){await sl.fill(String(a));const {t,g}=await read('age '+a);if(g.below&&w>320)fail.push(`${tag} age ${a}: main button below first view`);const yes=/ Yes/.test(t);if(yes&&first==null)first=a;if(!yes&&first!=null)fail.push(`${tag} Yes then No at ${a}`);const m=t.match(/(₹[\d.,]+(?: Cr| L)?) You would have|(₹[\d.,]+(?: Cr| L)?) They would have/);if(yes&&/ short\./.test(t))fail.push(`${tag} green while short at ${a}`);line.push(a+(yes?'Y':'n'))}
 if(age&&age!=='Now'&&first!==+age)fail.push(`${tag} first Yes ${first} but Plan ${age}: ${line.join(' ')}`);
 if(w===390&&name!=='family')await typeBack(p,tag,fail);
 if(w===390&&name!=='family'){await p.reload();const t=(await read('reload')).t;if(!/Your numbers/.test(t))fail.push(tag+' reload lost the answers: '+t.slice(0,80))}
 await c.close()}
{const p=await b.newPage();await typos(p,fail);await spendLine(p,fail);await p.close()}
fs.writeFileSync(path.join(OUT,'report.txt'),report.join('\n'));
console.log(views,'views.',fail.length?[...new Set(fail)].slice(0,60):'PASS');await b.close();process.exit(fail.length?1:0)})();
