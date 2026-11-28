const IDB_NAME = 'FinancaSQLOfflineDB';
const IDB_STORE = 'sqlite_store';
const IDB_KEY = 'main_db';

let db = null;
let barChart = null;
let doughnutChart = null;

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

// --- IndexedDB para persistência local do binário SQLite ---
function openIDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSavedDB() {
  const idb = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function persistDB() {
  if (!db) return;
  const data = db.export();
  const idb = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(data, IDB_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Inicialização Offline do SQLite (aponta para ./lib/sql-wasm.wasm) ---
async function initDatabase() {
  const [SQL, savedBytes] = await Promise.all([
    initSqlJs({ locateFile: (file) => `lib/${file}` }),
    loadSavedDB()
  ]);

  if (savedBytes) {
    db = new SQL.Database(new Uint8Array(savedBytes));
  } else {
    db = new SQL.Database();
    db.run(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL CHECK(type IN ('income', 'expense')),
        description TEXT NOT NULL,
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        date TEXT NOT NULL,
        notes TEXT DEFAULT ''
      );
    `);

    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    db.run(
      `INSERT INTO transactions (type, description, amount, category, date, notes) VALUES
       ('income', 'Salário Mensal', 5500.00, 'Salário', ?, 'Crédito em conta'),
       ('expense', 'Supermercado', 680.50, 'Alimentação', ?, 'Compras do mês'),
       ('expense', 'Aluguel', 1650.00, 'Moradia', ?, 'Transferência PIX');`,
      [`${month}-05`, `${month}-10`, `${month}-08`]
    );
    await persistDB();
  }
}

// --- Helpers de Consulta SQL ---
function queryAll(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2500);
}

// --- Renderização KPIs, Tabela e Gráficos ---
function refreshUI() {
  const selectedMonth = document.getElementById('monthFilter').value;

  const totalRow = queryAll(`
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE -amount END), 0) AS balance
    FROM transactions
  `)[0];

  const monthRow = queryAll(`
    SELECT
      COALESCE(SUM(CASE WHEN type='income' THEN amount ELSE 0 END), 0) AS income,
      COALESCE(SUM(CASE WHEN type='expense' THEN amount ELSE 0 END), 0) AS expense
    FROM transactions
    WHERE substr(date, 1, 7) = ?
  `, [selectedMonth])[0];

  const savingsRate = monthRow.income > 0
    ? Math.max(0, Math.round(((monthRow.income - monthRow.expense) / monthRow.income) * 100))
    : 0;

  document.getElementById('kpiBalance').textContent = BRL.format(totalRow.balance);
  document.getElementById('kpiIncome').textContent = BRL.format(monthRow.income);
  document.getElementById('kpiExpense').textContent = BRL.format(monthRow.expense);
  document.getElementById('kpiSavings').textContent = `${savingsRate}%`;
  document.getElementById('savingsBar').style.width = `${Math.min(100, savingsRate)}%`;

  renderTable(selectedMonth);
  renderCharts(selectedMonth);
}

function renderTable(selectedMonth) {
  const search = document.getElementById('searchInput').value.trim().toLowerCase();
  const typeFilter = document.getElementById('typeFilter').value;

  let sql = `SELECT * FROM transactions WHERE substr(date, 1, 7) = ?`;
  const params = [selectedMonth];

  if (typeFilter !== 'all') {
    sql += ` AND type = ?`;
    params.push(typeFilter);
  }
  if (search) {
    sql += ` AND (LOWER(description) LIKE ? OR LOWER(category) LIKE ?)`;
    params.push(`%${search}%`, `%${search}%`);
  }
  sql += ` ORDER BY date DESC, id DESC`;

  const rows = queryAll(sql, params);
  const tbody = document.getElementById('txTableBody');

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="5" class="center" style="color:var(--muted);padding:1.5rem;">Nenhuma transação encontrada neste filtro.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((r) => `
    <tr>
      <td>${r.date.split('-').reverse().join('/')}</td>
      <td>
        <strong>${escapeHtml(r.description)}</strong>
        ${r.notes ? `<div style="font-size:0.75rem;color:var(--muted)">${escapeHtml(r.notes)}</div>` : ''}
      </td>
      <td><span class="pill">${escapeHtml(r.category)}</span></td>
      <td class="right ${r.type === 'income' ? 'text-green' : 'text-red'}">
        ${r.type === 'income' ? '+' : '-'} ${BRL.format(r.amount)}
      </td>
      <td class="center">
        <button class="btn btn-ghost btn-icon" onclick="openEditModal(${r.id})" title="Editar">✏️</button>
        <button class="btn btn-ghost btn-icon" onclick="deleteTx(${r.id})" title="Excluir">🗑️</button>
      </td>
    </tr>
  `).join('');
}

function renderCharts(selectedMonth) {
  if (typeof Chart === 'undefined') return;

  const isDark = document.body.classList.contains('dark');
  const textColor = isDark ? '#cbd5e1' : '#475569';

  const monthly = queryAll(`
    SELECT substr(date, 1, 7) AS ym,
      SUM(CASE WHEN type='income' THEN amount ELSE 0 END) AS inc,
      SUM(CASE WHEN type='expense' THEN amount ELSE 0 END) AS exp
    FROM transactions
    GROUP BY ym
    ORDER BY ym DESC
    LIMIT 6
  `).reverse();

  if (barChart) barChart.destroy();
  barChart = new Chart(document.getElementById('barChart'), {
    type: 'bar',
    data: {
      labels: monthly.map((m) => m.ym),
      datasets: [
        { label: 'Receitas', data: monthly.map((m) => m.inc), backgroundColor: '#10b981', borderRadius: 6 },
        { label: 'Despesas', data: monthly.map((m) => m.exp), backgroundColor: '#ef4444', borderRadius: 6 }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { labels: { color: textColor } } },
      scales: {
        x: { ticks: { color: textColor } },
        y: { ticks: { color: textColor } }
      }
    }
  });

  const cats = queryAll(`
    SELECT category, SUM(amount) AS total
    FROM transactions
    WHERE type = 'expense' AND substr(date, 1, 7) = ?
    GROUP BY category
    ORDER BY total DESC
  `, [selectedMonth]);

  if (doughnutChart) doughnutChart.destroy();
  doughnutChart = new Chart(document.getElementById('doughnutChart'), {
    type: 'doughnut',
    data: {
      labels: cats.length ? cats.map((c) => c.category) : ['Sem despesas'],
      datasets: [{
        data: cats.length ? cats.map((c) => c.total) : [1],
        backgroundColor: cats.length
          ? ['#10b981', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6']
          : ['#94a3b8']
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: { legend: { position: 'right', labels: { color: textColor } } }
    }
  });
}

// --- CRUD: Criar, Editar e Excluir ---
window.openEditModal = function (id) {
  const tx = queryAll(`SELECT * FROM transactions WHERE id = ?`, [id])[0];
  if (!tx) return;
  document.getElementById('editId').value = tx.id;
  document.getElementById('editType').value = tx.type;
  document.getElementById('editAmount').value = tx.amount;
  document.getElementById('editDesc').value = tx.description;
  document.getElementById('editCategory').value = tx.category;
  document.getElementById('editDate').value = tx.date;
  document.getElementById('editNotes').value = tx.notes || '';
  document.getElementById('editModal').showModal();
};

window.deleteTx = async function (id) {
  db.run(`DELETE FROM transactions WHERE id = ?`, [id]);
  await persistDB();
  refreshUI();
  showToast('Transação excluída.');
};

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

// --- Eventos ---
document.addEventListener('DOMContentLoaded', async () => {
  const now = new Date();
  document.getElementById('monthFilter').value = now.toISOString().slice(0, 7);
  document.getElementById('txDate').value = now.toISOString().slice(0, 10);

  await initDatabase();
  refreshUI();

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  document.getElementById('themeToggle').addEventListener('click', () => {
    document.body.classList.toggle('dark');
    renderCharts(document.getElementById('monthFilter').value);
  });

  ['monthFilter', 'searchInput', 'typeFilter'].forEach((id) => {
    document.getElementById(id).addEventListener('input', refreshUI);
  });

  document.getElementById('txForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    db.run(
      `INSERT INTO transactions (type, description, amount, category, date, notes) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        document.getElementById('txType').value,
        document.getElementById('txDesc').value.trim(),
        parseFloat(document.getElementById('txAmount').value),
        document.getElementById('txCategory').value,
        document.getElementById('txDate').value,
        document.getElementById('txNotes').value.trim()
      ]
    );
    await persistDB();
    e.target.reset();
    document.getElementById('txDate').value = new Date().toISOString().slice(0, 10);
    refreshUI();
    showToast('Transação salva no SQLite!');
  });

  const modal = document.getElementById('editModal');
  document.getElementById('closeModalBtn').addEventListener('click', () => modal.close());
  document.getElementById('cancelEditBtn').addEventListener('click', () => modal.close());

  document.getElementById('editForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    db.run(
      `UPDATE transactions SET type=?, description=?, amount=?, category=?, date=?, notes=? WHERE id=?`,
      [
        document.getElementById('editType').value,
        document.getElementById('editDesc').value.trim(),
        parseFloat(document.getElementById('editAmount').value),
        document.getElementById('editCategory').value,
        document.getElementById('editDate').value,
        document.getElementById('editNotes').value.trim(),
        parseInt(document.getElementById('editId').value, 10)
      ]
    );
    await persistDB();
    modal.close();
    refreshUI();
    showToast('Transação atualizada!');
  });

  document.getElementById('runSqlBtn').addEventListener('click', async () => {
    const out = document.getElementById('sqlOutput');
    try {
      const results = db.exec(document.getElementById('sqlInput').value);
      await persistDB();
      refreshUI();
      if (!results.length) {
        out.innerHTML = `<p style="color:var(--green)">Comando executado com sucesso.</p>`;
        return;
      }
      const { columns, values } = results[0];
      out.innerHTML = `
        <table>
          <thead><tr>${columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>${values.map((row) => `<tr>${row.map((v) => `<td>${escapeHtml(v ?? 'NULL')}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      `;
    } catch (err) {
      out.innerHTML = `<p style="color:var(--red)">Erro SQL: ${escapeHtml(err.message)}</p>`;
    }
  });

  document.getElementById('exportDbBtn').addEventListener('click', () => {
    const blob = new Blob([db.export()], { type: 'application/x-sqlite3' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `financasql_${new Date().toISOString().slice(0, 10)}.db`;
    a.click();
  });

  document.getElementById('importDbInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const SQL = await initSqlJs({ locateFile: (f) => `lib/${f}` });
    db = new SQL.Database(new Uint8Array(buf));
    await persistDB();
    refreshUI();
    showToast('Banco .db importado com sucesso!');
  });
});
