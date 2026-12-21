'use strict';
// Front end: plain JavaScript, no build step.

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d) => (d ? new Date(d + 'T00:00:00').toLocaleDateString('en-GB') : '');

const state = { items: [], categories: [], staff: [], allStaff: [], stock: [] };

async function api(path, options = {}) {
  const res = await fetch('/api' + path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = isError ? 'error' : '';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, isError ? 7000 : 3000);
}

async function refresh() {
  [state.items, state.categories, state.allStaff, state.stock] = await Promise.all([
    api('/items'), api('/categories'), api('/staff?all=1'), api('/stock'),
  ]);
  state.staff = state.allStaff.filter((s) => s.active);
  renderStock();
  renderStaff();
  renderItems();
  fillPickers();
  $$('.line').forEach(updateAvail);
}

// ---------- tabs ----------
function showTab(name) {
  $$('nav button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + name; });
  if (name === 'history') renderHistory();
  location.hash = name;
}
$$('nav button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));

// ---------- pickers ----------
function departments() {
  return [...new Set(state.allStaff.map((s) => s.department).filter(Boolean))].sort();
}

function fillPickers() {
  $('#staff-options').innerHTML = state.staff
    .map((s) => `<option value="${esc(s.name)}">${esc(s.department || '')}</option>`).join('');
  $('#dept-options').innerHTML = departments().map((d) => `<option value="${esc(d)}">`).join('');

  const catOpts = state.categories.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
  $$('.category-select').forEach((sel) => { const v = sel.value; sel.innerHTML = catOpts; if (v) sel.value = v; });
  const sf = $('#stock-category');
  const sv = sf.value;
  sf.innerHTML = '<option value="">All categories</option>' +
    state.categories.map((c) => `<option>${esc(c.name)}</option>`).join('');
  sf.value = sv;

  $$('.item-select').forEach(fillItemSelect);
}

function fillItemSelect(sel) {
  const v = sel.value;
  const groups = state.categories.map((c) => {
    const opts = state.items.filter((i) => i.category_id === c.id)
      .map((i) => `<option value="${i.id}">${esc(i.name)}</option>`).join('');
    return opts ? `<optgroup label="${esc(c.name)}">${opts}</optgroup>` : '';
  }).join('');
  sel.innerHTML = '<option value="">Choose…</option>' + groups;
  sel.value = v;
  fillSizeSelect(sel);
}

function fillSizeSelect(itemSel) {
  const row = itemSel.closest('.row');
  const sizeSel = $('.size-select', row);
  const item = state.items.find((i) => i.id === Number(itemSel.value));
  const v = sizeSel.value;
  sizeSel.innerHTML = item
    ? item.sizes.map((s) => `<option value="${s.id}">${esc(s.size)} (${s.in_stock} in stock)</option>`).join('')
    : '';
  if (v && [...sizeSel.options].some((o) => o.value === v)) sizeSel.value = v;
}

function stockFor(sizeId) {
  const r = state.stock.find((s) => s.item_size_id === Number(sizeId));
  return r ? r.in_stock : 0;
}

function updateAvail(line) {
  const span = $('.avail', line);
  if (!span) return;
  const sizeId = $('.size-select', line).value;
  if (!sizeId) { span.textContent = ''; return; }
  const have = stockFor(sizeId);
  const isIssue = line.closest('#issue-form');
  const qty = Number($('.qty', line).value) || 0;
  span.textContent = `${have} in stock`;
  span.classList.toggle('short', Boolean(isIssue) && qty > have);
}

// ---------- line editor (shared by issue and delivery forms) ----------
function addLine(form) {
  const node = $('#line-template').content.firstElementChild.cloneNode(true);
  $('.lines', form).appendChild(node);
  const itemSel = $('.item-select', node);
  fillItemSelect(itemSel);
  itemSel.addEventListener('change', () => { fillSizeSelect(itemSel); updateAvail(node); });
  $('.size-select', node).addEventListener('change', () => updateAvail(node));
  $('.qty', node).addEventListener('input', () => updateAvail(node));
  $('.remove-line', node).addEventListener('click', () => {
    if ($$('.line', form).length > 1) node.remove();
  });
  return node;
}

function readLines(form) {
  return $$('.line', form).map((l) => ({
    item_size_id: Number($('.size-select', l).value),
    quantity: Number($('.qty', l).value),
  }));
}

function resetLineForm(form) {
  $('.lines', form).innerHTML = '';
  addLine(form);
}

for (const form of [$('#issue-form'), $('#delivery-form')]) {
  $('.add-line', form).addEventListener('click', () => addLine(form));
}

// ---------- issue ----------
const issueForm = $('#issue-form');
issueForm.to_type.addEventListener('change', () => {
  const dept = issueForm.to_type.value === 'department';
  $('.to-staff', issueForm).hidden = dept;
  $('.to-dept', issueForm).hidden = !dept;
});
issueForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = issueForm;
  const body = {
    issued_on: f.issued_on.value, issued_by: f.issued_by.value, notes: f.notes.value, lines: readLines(f),
  };
  if (f.to_type.value === 'staff') {
    const name = f.staff_name.value.trim().toLowerCase();
    const person = state.staff.find((s) => s.name.toLowerCase() === name);
    if (!person) return toast('Pick a member of staff from the list (add new staff on the Staff tab)', true);
    body.staff_id = person.id;
  } else {
    body.department = f.department.value;
  }
  try {
    const iss = await api('/issues', { method: 'POST', body });
    toast(`Issued to ${iss.staff_name || iss.department}`);
    localStorage.setItem('issued_by', f.issued_by.value);
    f.staff_name.value = ''; f.department.value = ''; f.notes.value = '';
    resetLineForm(f);
    await refresh();
  } catch (err) { toast(err.message, true); }
});

// ---------- delivery ----------
const deliveryForm = $('#delivery-form');
deliveryForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = deliveryForm;
  try {
    await api('/deliveries', {
      method: 'POST',
      body: { delivered_on: f.delivered_on.value, supplier: f.supplier.value, reference: f.reference.value, notes: f.notes.value, lines: readLines(f) },
    });
    toast('Delivery recorded, stock updated');
    f.supplier.value = ''; f.reference.value = ''; f.notes.value = '';
    resetLineForm(f);
    await refresh();
  } catch (err) { toast(err.message, true); }
});

const adjustForm = $('#adjust-form');
$('.item-select', adjustForm).addEventListener('change', (e) => fillSizeSelect(e.target));
adjustForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = adjustForm;
  try {
    const r = await api('/adjustments', {
      method: 'POST',
      body: { item_size_id: f.item_size_id.value, quantity: f.quantity.value, reason: f.reason.value, adjusted_on: f.adjusted_on.value },
    });
    toast(`Saved. Now ${r.in_stock} in stock`);
    f.quantity.value = '';
    await refresh();
  } catch (err) { toast(err.message, true); }
});

// ---------- stock ----------
function renderStock() {
  const cat = $('#stock-category').value;
  const lowOnly = $('#stock-low-only').checked;
  const items = state.items.filter((i) => !cat || i.category === cat);
  const rows = items.map((i) => {
    const sizes = i.sizes.filter((s) => !lowOnly || (s.reorder_level > 0 && s.in_stock <= s.reorder_level));
    if (!sizes.length) return '';
    const total = i.sizes.reduce((n, s) => n + s.in_stock, 0);
    const chips = sizes.map((s) => {
      const low = s.reorder_level > 0 && s.in_stock <= s.reorder_level;
      const cls = low ? 'low' : s.in_stock === 0 ? 'zero' : '';
      return `<span class="chip ${cls}">${esc(s.size)}: <b>${s.in_stock}</b></span>`;
    }).join('');
    return `<tr><td>${esc(i.category)}</td><td>${esc(i.name)}</td><td><div class="sizes">${chips}</div></td><td class="num">${total}</td></tr>`;
  }).join('');
  $('#stock-table').innerHTML = rows
    ? `<table><thead><tr><th>Category</th><th>Item</th><th>By size</th><th class="num">Total</th></tr></thead><tbody>${rows}</tbody></table>`
    : '<p class="empty">Nothing to show.</p>';
}
$('#stock-category').addEventListener('change', renderStock);
$('#stock-low-only').addEventListener('change', renderStock);

// ---------- staff ----------
function renderStaff() {
  const q = $('#staff-search').value.trim().toLowerCase();
  const showLeft = $('#staff-show-left').checked;
  const list = state.allStaff.filter((s) => (showLeft || s.active) && (!q || s.name.toLowerCase().includes(q)));
  $('#staff-table').innerHTML = list.length
    ? `<table><thead><tr><th>Name</th><th>Department</th><th></th></tr></thead><tbody>${list.map((s) => `
        <tr><td><button class="link" data-history="${s.id}">${esc(s.name)}</button>${s.active ? '' : ' <span class="hint">(left)</span>'}</td>
        <td>${esc(s.department || '')}</td>
        <td><button class="secondary" data-toggle="${s.id}" data-active="${s.active}">${s.active ? 'Mark as left' : 'Mark as current'}</button></td></tr>`).join('')}
      </tbody></table>`
    : '<p class="empty">No staff yet.</p>';
}
$('#staff-search').addEventListener('input', renderStaff);
$('#staff-show-left').addEventListener('change', renderStaff);
$('#staff-table').addEventListener('click', async (e) => {
  const t = e.target;
  if (t.dataset.toggle) {
    await api(`/staff/${t.dataset.toggle}`, { method: 'PATCH', body: { active: t.dataset.active !== '1' } });
    await refresh();
  } else if (t.dataset.history) {
    const person = state.allStaff.find((s) => s.id === Number(t.dataset.history));
    const rows = await api(`/staff/${person.id}/history`);
    $('#staff-history').innerHTML = `<h2>Issued to ${esc(person.name)}</h2>` + (rows.length
      ? `<table><thead><tr><th>Date</th><th>Item</th><th>Size</th><th class="num">Qty</th><th>Issued by</th></tr></thead><tbody>${rows.map((r) => `
          <tr><td>${fmtDate(r.issued_on)}</td><td>${esc(r.item)}</td><td>${esc(r.size)}</td><td class="num">${r.quantity}</td><td>${esc(r.issued_by || '')}</td></tr>`).join('')}</tbody></table>`
      : '<p class="empty">Nothing issued yet.</p>');
    $('#staff-history').scrollIntoView({ behavior: 'smooth' });
  }
});
$('#staff-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const s = await api('/staff', { method: 'POST', body: { name: f.name.value, department: f.department.value } });
    toast(`Added ${s.name}`);
    f.reset();
    await refresh();
  } catch (err) { toast(err.message, true); }
});

// ---------- items ----------
function renderItems() {
  $('#items-table').innerHTML = state.categories.map((c) => {
    const items = state.items.filter((i) => i.category_id === c.id);
    const rows = items.map((i) => `
      <tr><td>${esc(i.name)}</td>
      <td><div class="sizes">${i.sizes.map((s) => `<span class="chip">${esc(s.size)}
        <span class="hint">reorder at</span> <input type="number" min="0" value="${s.reorder_level}" data-size="${s.id}" style="width:56px;padding:1px 4px"></span>`).join('')}</div></td>
      <td><button class="secondary" data-add-size="${i.id}">+ Size</button></td></tr>`).join('');
    return `<h3>${esc(c.name)}</h3>` + (rows
      ? `<table><thead><tr><th>Item</th><th>Sizes and reorder levels</th><th></th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="empty">No items yet.</p>');
  }).join('');
}
$('#items-table').addEventListener('change', async (e) => {
  if (!e.target.dataset.size) return;
  try {
    await api(`/sizes/${e.target.dataset.size}`, { method: 'PATCH', body: { reorder_level: Number(e.target.value) } });
    toast('Reorder level saved');
    await refresh();
  } catch (err) { toast(err.message, true); }
});
$('#items-table').addEventListener('click', async (e) => {
  const id = e.target.dataset.addSize;
  if (!id) return;
  const size = prompt('New size name');
  if (!size) return;
  try { await api(`/items/${id}/sizes`, { method: 'POST', body: { size } }); await refresh(); }
  catch (err) { toast(err.message, true); }
});
$('#item-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const item = await api('/items', { method: 'POST', body: { category_id: f.category_id.value, name: f.name.value, sizes: f.sizes.value } });
    toast(`Added ${item.name}`);
    f.name.value = ''; f.sizes.value = '';
    await refresh();
  } catch (err) { toast(err.message, true); }
});
$('#category-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/categories', { method: 'POST', body: { name: e.target.name.value } });
    e.target.reset();
    await refresh();
  } catch (err) { toast(err.message, true); }
});

// ---------- history ----------
async function renderHistory() {
  const [issues, deliveries] = await Promise.all([api('/issues'), api('/deliveries')]);
  const lineList = (ls) => ls.map((l) => `${l.quantity} × ${esc(l.item)} (${esc(l.size)})`).join('<br>');
  $('#issues-table').innerHTML = issues.length
    ? `<table><thead><tr><th>Date</th><th>To</th><th>Items</th><th>Issued by</th><th></th></tr></thead><tbody>${issues.map((i) => `
        <tr><td>${fmtDate(i.issued_on)}</td><td>${esc(i.staff_name || i.department)}</td><td>${lineList(i.lines)}</td>
        <td>${esc(i.issued_by || '')}</td><td><button class="danger" data-del-issue="${i.id}">Undo</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No issues yet.</p>';
  $('#deliveries-table').innerHTML = deliveries.length
    ? `<table><thead><tr><th>Date</th><th>Supplier</th><th>Ref</th><th>Items</th><th></th></tr></thead><tbody>${deliveries.map((d) => `
        <tr><td>${fmtDate(d.delivered_on)}</td><td>${esc(d.supplier || '')}</td><td>${esc(d.reference || '')}</td><td>${lineList(d.lines)}</td>
        <td><button class="danger" data-del-delivery="${d.id}">Undo</button></td></tr>`).join('')}</tbody></table>`
    : '<p class="empty">No deliveries yet.</p>';
}
$('#tab-history').addEventListener('click', async (e) => {
  const { delIssue, delDelivery } = e.target.dataset;
  if (!delIssue && !delDelivery) return;
  if (!confirm('Undo this record? Stock will be adjusted back.')) return;
  try {
    await api(delIssue ? `/issues/${delIssue}` : `/deliveries/${delDelivery}`, { method: 'DELETE' });
    toast('Undone');
    await refresh();
    renderHistory();
  } catch (err) { toast(err.message, true); }
});

// ---------- start ----------
(async function init() {
  for (const input of $$('input[type=date]')) input.value = today();
  issueForm.issued_by.value = localStorage.getItem('issued_by') || '';
  await refresh();
  resetLineForm(issueForm);
  resetLineForm(deliveryForm);
  const tab = location.hash.slice(1);
  if (tab && $('#tab-' + tab)) showTab(tab);
})().catch((err) => toast(err.message, true));
