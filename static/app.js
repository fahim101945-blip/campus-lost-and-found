const find = (selector) => document.querySelector(selector);
const searchForm = find("#search-form");
const reportForm = find("#report-form");
const loginForm = find("#login-form");
const results = find("#results");
const resultStatus = find("#results-status");
const photoInput = find("#photo");
const loginDialog = find("#login-dialog");
const reportDialog = find("#report-dialog");
const detailsDialog = find("#details-dialog");
const accountDialog = find("#account-dialog");
const categorySymbols = {
  Accessories: "◈", Bags: "▣", Clothing: "◇", Electronics: "♫", Keys: "⚿", Other: "＋",
};
let reports = [];
let student = null;
let mine = false;
let afterLogin = null;
let photo = null;
let photoVersion = 0;
let photoPending = false;
let activeSearch = 0;
let boardMessage = "";

function element(tag, content = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = content;
  if (className) node.className = className;
  return node;
}

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("Could not reach the local server. Check the VS Code terminal.");
  }
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The request could not be completed.");
  return data;
}

function jsonRequest(method, data) {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) };
}

function updateAccount() {
  find("#account-button").textContent = student ? student.name : "Student sign-in";
  find("#account-summary").textContent = student ? student.name : "";
}

function loginThen(action) {
  if (student) {
    action();
    return;
  }
  afterLogin = action;
  find("#login-status").textContent = "";
  loginDialog.showModal();
}

function openReport() {
  loginThen(() => reportDialog.showModal());
}

function showBoard(privateView) {
  mine = privateView;
  boardMessage = "";
  searchForm.reset();
  find("#reports-heading").textContent = mine ? "My Reports" : "Recent reports";
  find("#board-intro").textContent = mine
    ? "View and resolve the reports you submitted."
    : "Search by item name, location or description.";
  find("#reports").scrollIntoView();
  refresh();
}

function badge(label) {
  return element("span", label, "badge " + label.toLowerCase());
}

function ageInDays(timestamp) {
  const date = new Date(timestamp.replace(" ", "T") + "Z");
  return Math.floor((Date.now() - date.getTime()) / 86400000);
}

function ageLabel(timestamp) {
  const days = ageInDays(timestamp);
  if (Number.isNaN(days)) return "";
  if (days <= 0) return "Reported today";
  return days === 1 ? "Reported 1 day ago" : `Reported ${days} days ago`;
}

function badges(report) {
  const group = element("div", "", "badges");
  group.append(badge(report.kind), badge(report.status)); 
    if (report.status === "Open" && ageInDays(report.created_at) >= 30) {
    group.append(element("span", "Unclaimed 30+ days", "badge old"));
  }
  return group;
}

const illustratedItems = new Set([
  "black-umbrella", "blue-headphones", "silver-keyring", "wristwatch",
  "phone-charger", "laptop-bag", "water-bottle", "usb-drive", "black-scarf",
  "student-notebook", "grey-hoodie", "wireless-mouse", "travel-card-holder",
  "canvas-tote", "house-keys"
]);

function media(report) {
  let key = report.title.toLowerCase().trim().replace(/\s+/g, "-");
  if (key === "silver-key-ring") key = "silver-keyring";
  if (!illustratedItems.has(key)) key = report.category.toLowerCase();
  const fallback = `/item-images/${key}.jpg`;
  const image = element("img", "", "item-media");
  image.alt = report.photo_url ? report.title : `Illustrative image of ${report.title}`;
  image.loading = "lazy";
  image.addEventListener("error", () => {
    if (image.getAttribute("src") !== fallback) {
      image.alt = `Illustrative image of ${report.title}`;
      image.src = fallback;
    }
  });
  image.src = report.photo_url || fallback;
  return image;
}

function dateLabel(timestamp) {
  const date = new Date(timestamp.replace(" ", "T") + "Z");
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium" }).format(date);
}

function card(report) {
  const item = element("li", "", "item-card");
  const body = element("div", "", "card-body");
  const details = element("button", "View details →", "plain");
  details.type = "button";
  details.dataset.details = report.id;
  details.setAttribute("aria-label", "View details for " + report.title);
  details.addEventListener("click", () => showDetails(report));
  body.append(badges(report), element("h3", report.title),
    element("p", `${report.location} · ${dateLabel(report.created_at)}`, "meta place"),  element("p", ageLabel(report.created_at), "meta"), details);
  const frame = element("div", "", "media-frame");
  const pill = element("span", report.kind, "kind-pill " + report.kind.toLowerCase());
  pill.setAttribute("aria-hidden", "true");
  frame.append(media(report), pill);
  item.append(frame, body);
  if (report.held_at) details.before(element("p", report.held_at === "With the finder" ? "Kept by the finder. Claim this item to arrange a handover." : "Collect from: " + report.held_at, "meta"));
  return item;
}

function render(query) {
  const filters = new FormData(searchForm);
  const kind = filters.get("kind");
  const category = filters.get("category");
  const status = find("#status-filter").value;
  const place = find("#location-filter").value;
  find("#clear").hidden = !query && !kind && !category && !status && !place;
  const visible = reports.filter((report) =>
    (!find("#status-filter").value || report.status === find("#status-filter").value) && (!mine || report.owned) && (!kind || report.kind === kind) && (!category || report.category === category) && (!place || report.location.toLowerCase().includes(place.toLowerCase()))
  ); 
  const order = find("#sort-order").value;
  if (order === "oldest") visible.sort((a, b) => a.id - b.id);
  else if (order === "az") visible.sort((a, b) => a.title.localeCompare(b.title));
  else visible.sort((a, b) => b.id - a.id);
  results.replaceChildren(...visible.map(card));
  let summary;
  if (visible.length) {
    summary = visible.length === 1 ? "1 report" : `${visible.length} reports`;
  } else if (mine && !query && !kind && !category && !status && !place) {
    summary = "You have no reports yet.";
  } else {
    summary = query || kind || category || status || place
      ? "No reports match your search. Try a different word, or select Clear filters to see all reports."
      : "No reports have been submitted.";
  }
  resultStatus.textContent = [boardMessage, summary].filter(Boolean).join(" ");
}

async function refresh() {
  const version = ++activeSearch;
  const query = find("#query").value.trim();
  try {
    const data = await request("/api/reports?q=" + encodeURIComponent(query));
    if (version !== activeSearch) return;
    reports = data;
    render(query);
  } catch (error) {
    if (version !== activeSearch) return;
    resultStatus.textContent = error.message;
    results.replaceChildren();
  }
}

function showDetails(report) {
  find("#detail-title").textContent = report.title;
  find("#detail-status").textContent = "";
  const contents = [badges(report), media(report),
    element("p", `${report.category} · ${report.location} · ${dateLabel(report.created_at)}`, "meta"),
    element("p", report.description, "description")];
  if (report.owned && report.status === "Open") {
    const resolve = element("button", "Mark as resolved", "primary");
    resolve.type = "button";
    resolve.addEventListener("click", async () => {
      resolve.disabled = true;
      try {
        await request("/api/reports/" + report.id, { method: "PATCH" });
        boardMessage = report.title + " marked as resolved.";
        detailsDialog.close();
        await refresh();
        find(`[data-details="${report.id}"]`)?.focus();
      } catch (error) {
        find("#detail-status").textContent = error.message;
        resolve.disabled = false;
      }
    });
    contents.push(resolve);
  }
  find("#detail-content").replaceChildren(...contents);
  detailsDialog.showModal();
}

function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function preparePhoto(file) {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Photo encoding failed.")), "image/jpeg", .84);
    });
  } finally {
    bitmap.close();
  }
}

function clearPhoto() {
  photoVersion++;
  photo = null;
  photoPending = false;
  photoInput.value = "";
  find("#photo-preview").removeAttribute("src");
  find("#preview-wrap").hidden = true;
}

photoInput.addEventListener("change", async () => {
  const file = photoInput.files[0];
  const version = ++photoVersion;
  const status = find("#form-status");
  photo = null;
  photoPending = Boolean(file);
  find("#preview-wrap").hidden = true;
  status.textContent = file ? "Preparing photo…" : "";
  if (!file) return;
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      throw new Error("Choose a JPEG, PNG or WebP photo up to 2 MB.");
    }
    let prepared;
    try {
      prepared = await readDataUrl(await preparePhoto(file));
    } catch {
      throw new Error("That image could not be opened. Choose a different photo.");
    }
    if (version !== photoVersion) return;
    photo = prepared.split(",")[1];
    find("#photo-preview").src = prepared;
    find("#preview-wrap").hidden = false;
    status.textContent = "";
  } catch (error) {
    if (version !== photoVersion) return;
    clearPhoto();
    status.textContent = error.message;
  } finally {
    if (version === photoVersion) photoPending = false;
  }
});

find("#remove-photo").addEventListener("click", () => {
  clearPhoto();
  find("#form-status").textContent = "";
  photoInput.focus();
});

reportForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const status = find("#form-status");
  if (photoPending) {
    status.textContent = "Wait for the photo preview before submitting.";
    return;
  }
  const button = reportForm.querySelector("button[type=submit]");
  button.disabled = true;
  status.textContent = "";
  const draft = Object.fromEntries(new FormData(reportForm));
  draft.photo = photo;
  try {
    const saved = await request("/api/reports", jsonRequest("POST", draft));
    reportForm.reset();
    clearPhoto();
    searchForm.reset();
    reportDialog.close();
    boardMessage = saved.title + " saved.";
    find("#reports").scrollIntoView();
    await refresh();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector("button[type=submit]");
  const status = find("#login-status");
  button.disabled = true;
  status.textContent = "";
  try {
    student = await request("/api/session", jsonRequest("POST", Object.fromEntries(new FormData(loginForm))));
    const next = afterLogin;
    updateAccount();
    loginForm.reset();
    loginDialog.close();
    await refresh();
    if (next) next();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
loginDialog.addEventListener("close", () => { afterLogin = null; });

find("#account-button").addEventListener("click", () => {
  find("#account-status").textContent = "";
  loginThen(() => accountDialog.showModal());
});
find("#sign-out").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await request("/api/session", { method: "DELETE" });
    student = null;
    updateAccount();
    reportForm.reset();
    clearPhoto();
    find("#form-status").textContent = "";
    accountDialog.close();
    showBoard(false);
  } catch (error) {
    find("#account-status").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

find("#new-report").addEventListener("click", openReport);
find("#board-action").addEventListener("click", openReport);
find("#my-reports").addEventListener("click", () => loginThen(() => showBoard(true)));
for (const link of [find("#browse-link"), find("#hero-browse")]) {
  link.addEventListener("click", () => { if (mine) showBoard(false); });
}
for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}
searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  boardMessage = "";
  refresh();
});
searchForm.addEventListener("change", (event) => {
  if (!["kind", "category"].includes(event.target.name)) return;
  boardMessage = "";
  refresh();
});
find("#clear").addEventListener("click", () => {
  searchForm.reset();
  boardMessage = "";
  find("#query").focus();
  refresh();
});
find("#motion-button").addEventListener("click", (event) => {
  const button = event.currentTarget;
  const paused = button.closest(".hero-visual").classList.toggle("paused");
  button.textContent = paused ? "Resume animation" : "Pause animation";
  button.setAttribute("aria-pressed", String(paused));
});

async function start() {
  try {
    student = await request("/api/session");
    if (!student.student_id) student = null;
    updateAccount();
  } catch (error) {
    resultStatus.textContent = error.message;
  }
  await refresh();
}
start();

// Extended dashboard and account tools.
const theme = find('#theme');
function applyTheme(dark){document.documentElement.classList.toggle('dark',dark);theme.textContent=dark?'☀ Light':'◐ Dark';localStorage.setItem('campus-theme',dark?'dark':'light');}
applyTheme(localStorage.getItem('campus-theme')==='dark');theme.onclick=()=>applyTheme(!document.documentElement.classList.contains('dark'));
find('#show-password').onclick=()=>{const p=find('#password');p.type=p.type==='password'?'text':'password';find('#show-password').textContent=p.type==='password'?'Show password':'Hide password';};
async function metrics(){try{const d=await request('/api/overview');find('#metrics').replaceChildren(...[['total','Total reports'],['lost','Open lost items'],['found','Open found items'],['returned','Returned / resolved'],['pending','Pending claims'],['rejected','Rejected claims']].map(([k,label])=>{const n=element('div','','metric');n.append(element('strong',String(d[k])),element('span',label));return n;}));const chart=find('#analytics-chart');chart.replaceChildren();for(const [label,value] of [['Open lost',d.lost],['Open found',d.found],['Resolved',d.returned]]){const line=element('div','','analytic-line');const bar=document.createElement('progress');bar.max=Math.max(1,d.total);bar.value=value;line.append(element('span',label+' · '+value),bar);chart.append(line);}}catch{}}
const oldRefresh=refresh;refresh=async function(){await oldRefresh();await metrics();};metrics();
find('#status-filter').onchange=()=>render(find('#query').value.trim()); 
find('#sort-order').onchange=()=>render(find('#query').value.trim());
find('#location-filter').onchange=()=>render(find('#query').value.trim());
const oldDetails=showDetails;showDetails=async function(report){oldDetails(report);const area=find('#detail-content');const actions=element('div','','detail-actions');area.append(actions);const btn=(label,fn)=>{const b=element('button',label,'outline');b.type='button';b.onclick=async()=>{try{await fn();}catch(e){find('#detail-status').textContent=e.message;}};actions.append(b);};
if(report.kind==='Found'&&report.status==='Open'&&!report.owned)btn('Claim this item',async()=>{if(!student){detailsDialog.close();loginThen(()=>showDetails(report));return;}const note=prompt('Private ownership evidence (10–500 characters). Do not include sensitive information.');if(note===null)return;await request('/api/reports/'+report.id+'/claim',jsonRequest('POST',{note}));find('#detail-status').textContent='Claim submitted. Check your dashboard for updates.';});
if(report.owned||student?.student_id==='FAHIM01'){btn('Edit details',async()=>{const d={};for(const k of ['title','location','description']){d[k]=prompt('Edit '+k,report[k]);if(d[k]===null)return;}await request('/api/reports/'+report.id,jsonRequest('PUT',d));detailsDialog.close();await refresh();});btn('Delete report',async()=>{if(!confirm('Permanently delete this report?'))return;await request('/api/reports/'+report.id,{method:'DELETE'});detailsDialog.close();await refresh();});}
try{const all=await request('/api/reports?q=');if(!detailsDialog.open||find('#detail-title').textContent!==report.title)return;const words=report.title.toLowerCase().split(/\W+/).filter(w=>w.length>2);const matches=all.filter(r=>r.id!==report.id&&r.kind!==report.kind&&r.status==='Open'&&r.category===report.category).map(r=>({r,score:words.filter(w=>r.title.toLowerCase().includes(w)).length})).sort((a,b)=>b.score-a.score).slice(0,3);if(matches.length){area.append(element('h3','Possible matches'));for(const {r} of matches){const b=element('button',r.title+' · '+r.location,'plain');b.onclick=()=>{detailsDialog.close();showDetails(r);};area.append(b);}}}catch{}};
const dash=find('#dash-dialog');find('#dash-close').onclick=()=>dash.close();async function openDashboard(){const content=find('#dash-content');content.textContent='Loading…';if(!dash.open)dash.showModal();try{const d=await request('/api/dashboard');content.replaceChildren(element('p',student.name+(d.admin?' · Administrator':' · Student')),element('h3','My reports'));const own=d.claims.filter(c=>c.claimant===student.student_id);content.append(element('p',`${d.reports.length} reports · ${own.length} claims · ${own.filter(c=>c.status==='Approved').length} received · ${own.filter(c=>c.status==='Pending').length} pending`));for(const r of d.reports)content.append(element('p',r.title+' · '+r.kind+' · '+r.status,'dash-entry'));content.append(element('h3','My claims'));for(const c of own)content.append(element('p',c.title+' · '+(c.status==='Approved'?'Received':c.status==='Pending'?'Not received — pending':'Rejected'),'dash-entry'));content.append(element('h3','Incoming claims & notifications'));d.claims=d.claims.filter(c=>c.claimant!==student.student_id);if(!d.claims.length)content.append(element('p','No claims yet.'));for(const c of d.claims){const n=element('div','','dash-entry');n.append(element('strong',c.title+' · '+c.status),element('p',c.note));if(c.can_review&&c.status==='Pending')for(const status of ['Approved','Rejected']){const b=element('button',status==='Approved'?'Confirm returned & approve':'Reject','outline');b.onclick=async()=>{if(status==='Approved'&&!confirm('Confirm the item has been physically returned?'))return;try{await request('/api/claims/'+c.id,jsonRequest('PATCH',{status}));await refresh();await openDashboard();}catch(e){n.append(element('p',e.message));}};n.append(b);}content.append(n);}content.append(element('h3','Recent activity'));for(const a of d.activity)content.append(element('p',a.message+' · '+dateLabel(a.created_at),'dash-entry'));if(!d.activity.length)content.append(element('p','No activity yet.'));}catch(e){content.textContent=e.message;}}
find('#dashboard').onclick=()=>loginThen(openDashboard);

async function loadReviews(){try{const rows=await request('/api/reviews');const list=find('#review-list');list.replaceChildren();if(!rows.length){list.append(element('p','No reviews yet. Share your experience after using the service.'));}for(const r of rows){const card=element('div','','dash-entry');const head=element('div','','review-author');if(r.avatar){const im=document.createElement('img');im.src='data:image/jpeg;base64,'+r.avatar;im.alt='';im.className='review-avatar';head.append(im);}else{head.append(element('span',r.name.slice(0,1),'review-initial'));}head.append(element('strong',r.name));card.append(head,element('strong','★'.repeat(r.rating)+'☆'.repeat(5-r.rating)),element('p',r.comment));if(r.date)card.append(element('small',new Date(r.date.replace(' ','T')+'Z').toLocaleDateString('en-GB')));list.append(card);}}catch(e){find('#review-status').textContent=e.message;}}
find('#review-form').onsubmit=async e=>{e.preventDefault();loginThen(async()=>{const data=Object.fromEntries(new FormData(find('#review-form')));data.rating=Number(data.rating);try{await request('/api/reviews',jsonRequest('POST',data));find('#review-status').textContent='Review saved.';find('#review-form').reset();await loadReviews();}catch(err){find('#review-status').textContent=err.message;}});};loadReviews();
