import { INITIAL_BOM_SEED } from './bom_seed.js';

const MAIN_SPREADSHEET_ID = '1zNqfqYFt4DTstU2AnHJFrkgtBH7Ee1mOqw79pHvUxfQ';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex) {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

function generateToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function hashPassword(password, saltHex, iterations = 10000) {
  const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return `v2:${iterations}:${bytesToHex(salt)}:${bytesToHex(new Uint8Array(bits))}`;
}

async function verifyPassword(password, storedHash) {
  const s = String(storedHash || '');
  const parts = s.split(':');
  if (parts.length === 4 && parts[0] === 'v2') {
    const iters = Number(parts[1]) || 10000;
    const computed = await hashPassword(password, parts[2], iters);
    return computed === s;
  }
  if (parts.length === 2) {
    const salt = hexToBytes(parts[0]);
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      key,
      256
    );
    return `${parts[0]}:${bytesToHex(new Uint8Array(bits))}` === s;
  }
  return false;
}

const DEFAULT_APP_CONFIG = {
  portal: {
    appTitle: 'Kebutuhan RMPM & Perhitungan ITR',
    branchName: 'Unit Produksi Makassar',
    allowSelfRegister: true
  },
  menus: [
    { key: 'overview', label: 'Overview', enabled: true },
    { key: 'params', label: 'Parameter', enabled: true },
    { key: 'spk', label: 'Input SPK', enabled: true },
    { key: 'table', label: 'Tabel ITR', enabled: true },
    { key: 'bom_db', label: 'BOM (D1)', enabled: true },
    { key: 'sync', label: 'Sinkron', enabled: true },
    { key: 'sheet_link', label: 'Sheet Asli', enabled: true }
  ],
  rolePermissions: {
    admin: {
      canEditSpk: true,
      canEditActual: true,
      canManageBom: true,
      canExportPrint: true
    },
    staff: {
      canEditSpk: true,
      canEditActual: true,
      canManageBom: false,
      canExportPrint: true
    }
  },
  telegram: {
    botToken: '',
    chatId: '',
    threadId: ''
  },
  rmpmSettings: {}
};

let authTablesReady = false;
async function ensureAuthTables(db) {
  if (authTablesReady) return;
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        full_name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        department TEXT NOT NULL DEFAULT 'Produksi',
        role TEXT NOT NULL DEFAULT 'staff',
        status TEXT NOT NULL DEFAULT 'active',
        password_hash TEXT NOT NULL,
        created_at TEXT DEFAULT (datetime('now'))
      )`
    )
    .run();

  // Safe migration for existing D1 tables created before role/status columns existed
  try {
    await db.prepare("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'staff'").run();
  } catch (e) {}
  try {
    await db.prepare("ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active'").run();
  } catch (e) {}

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT DEFAULT (datetime('now')),
        expires_at TEXT NOT NULL
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS app_settings (
        setting_key TEXT PRIMARY KEY,
        setting_value TEXT NOT NULL,
        updated_at TEXT DEFAULT (datetime('now'))
      )`
    )
    .run();

  // Ensure default Master Admin exists
  const masterExists = await db
    .prepare("SELECT id FROM users WHERE role = 'master_admin' LIMIT 1")
    .first();
  if (!masterExists) {
    const defaultEmail = 'admin@agrinesia.co.id';
    const existingAdmin = await db.prepare('SELECT id FROM users WHERE email = ?1').bind(defaultEmail).first();
    if (existingAdmin) {
      await db.prepare("UPDATE users SET role = 'master_admin', status = 'active' WHERE id = ?1")
        .bind(existingAdmin.id)
        .run();
    } else {
      const hash = await hashPassword('AdminAgrinesia2026!');
      await db
        .prepare(
          "INSERT INTO users (full_name, email, department, role, status, password_hash) VALUES (?1, ?2, ?3, 'master_admin', 'active', ?4)"
        )
        .bind('Master Admin Agrinesia', defaultEmail, 'Master Admin', hash)
        .run();
    }
  }
  authTablesReady = true;
}

async function getAppConfigFromDb(db) {
  if (!db) return DEFAULT_APP_CONFIG;
  try {
    await ensureAuthTables(db);
    const row = await db
      .prepare("SELECT setting_value AS val FROM app_settings WHERE setting_key = 'app_config'")
      .first();
    if (!row || !row.val) return DEFAULT_APP_CONFIG;
    const parsed = JSON.parse(row.val);
    return {
      portal: { ...DEFAULT_APP_CONFIG.portal, ...(parsed.portal || {}) },
      menus: Array.isArray(parsed.menus) && parsed.menus.length > 0 ? parsed.menus : DEFAULT_APP_CONFIG.menus,
      rolePermissions: {
        admin: { ...DEFAULT_APP_CONFIG.rolePermissions.admin, ...(parsed.rolePermissions?.admin || {}) },
        staff: { ...DEFAULT_APP_CONFIG.rolePermissions.staff, ...(parsed.rolePermissions?.staff || {}) }
      },
      telegram: { ...DEFAULT_APP_CONFIG.telegram, ...(parsed.telegram || {}) },
      rmpmSettings: parsed.rmpmSettings && typeof parsed.rmpmSettings === 'object' ? parsed.rmpmSettings : {}
    };
  } catch (e) {
    return DEFAULT_APP_CONFIG;
  }
}

async function getSessionUser(request, db) {
  const token = getBearerToken(request);
  if (!token || !db) return null;
  await ensureAuthTables(db);
  const row = await db
    .prepare(
      `SELECT u.id, u.full_name AS fullName, u.email, u.department, u.role, u.status, s.expires_at AS expiresAt
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?1`
    )
    .bind(token)
    .first();

  if (!row || row.status !== 'active' || new Date(row.expiresAt).getTime() < Date.now()) {
    return null;
  }
  return {
    id: row.id,
    fullName: row.fullName,
    email: row.email,
    department: row.department,
    role: row.role || 'staff',
    status: row.status || 'active'
  };
}

function getBearerToken(request) {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return '';
  return auth.slice(7).trim();
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS
    }
  });
}

// Pastikan tabel `bom_versions` dan `bom` ada di Cloudflare D1 dan otomatis terisi (auto-seed BOM 1)
async function ensureBomTableAndSeed(db) {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS bom_versions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        description TEXT DEFAULT '',
        created_at TEXT DEFAULT (datetime('now'))
      )`
    )
    .run();

  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS bom (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        version_id INTEGER NOT NULL DEFAULT 1,
        varian_kue TEXT NOT NULL,
        bahan_baku TEXT NOT NULL,
        satuan TEXT NOT NULL,
        qty_per_box REAL NOT NULL DEFAULT 0,
        updated_at TEXT DEFAULT (datetime('now'))
      )`
    )
    .run();

  try {
    await db.prepare('ALTER TABLE bom ADD COLUMN version_id INTEGER NOT NULL DEFAULT 1').run();
  } catch (e) {}

  const verCount = await db.prepare('SELECT COUNT(*) AS total FROM bom_versions').first();
  if (!verCount || Number(verCount.total) === 0) {
    await db
      .prepare("INSERT INTO bom_versions (id, name, description) VALUES (1, 'BOM 1 (Utama)', 'Resep standar produksi Makassar')")
      .run();
  }

  const countRow = await db.prepare('SELECT COUNT(*) AS total FROM bom').first();
  const total = countRow ? Number(countRow.total) : 0;

  if (total === 0 && INITIAL_BOM_SEED.length > 0) {
    await insertBomBatch(db, INITIAL_BOM_SEED, 1);
  }
}

async function insertBomBatch(db, items, versionId = 1) {
  const chunkSize = 50;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const stmts = chunk.map((item) =>
      db
        .prepare(
          'INSERT INTO bom (version_id, varian_kue, bahan_baku, satuan, qty_per_box) VALUES (?1, ?2, ?3, ?4, ?5)'
        )
        .bind(
          Number(versionId) || 1,
          String(item.varianKue).trim().toUpperCase(),
          String(item.bahanBaku).trim().toUpperCase(),
          String(item.satuan || 'KG').trim().toUpperCase(),
          Number(item.qtyPerBox) || 0
        )
    );
    await db.batch(stmts);
  }
}

// Tarik data BOM langsung dari Google Sheets untuk sinkronisasi ke Cloudflare D1
async function fetchLiveBomFromGoogleSheet() {
  const targetUrl = `https://docs.google.com/spreadsheets/d/${MAIN_SPREADSHEET_ID}/gviz/tq?tqx=out:json&sheet=BOM`;
  const resp = await fetch(targetUrl);
  const text = await resp.text();

  const startIdx = text.indexOf('{');
  const endIdx = text.lastIndexOf('}');
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('Format respons Google Sheets BOM tidak valid');
  }

  const payload = JSON.parse(text.slice(startIdx, endIdx + 1));
  const rows = payload?.table?.rows || [];
  const parsed = [];

  for (const r of rows) {
    const c = r.c || [];
    const varianKue = c[0]?.v ? String(c[0].v).trim().toUpperCase() : '';
    const bahanBaku = c[1]?.v ? String(c[1].v).trim().toUpperCase() : '';
    const satuan = c[2]?.v ? String(c[2].v).trim().toUpperCase() : 'KG';
    const rawQty = c[3]?.v;

    let qtyPerBox = 0;
    if (typeof rawQty === 'number') {
      qtyPerBox = rawQty;
    } else if (typeof rawQty === 'string') {
      qtyPerBox = parseFloat(rawQty.replace(/\./g, '').replace(',', '.')) || 0;
    }

    if (
      varianKue &&
      varianKue !== '-' &&
      varianKue !== 'VARIAN KUE' &&
      bahanBaku &&
      qtyPerBox > 0
    ) {
      parsed.push({ varianKue, bahanBaku, satuan, qtyPerBox });
    }
  }

  return parsed;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // Public app config (botToken hanya diberikan ke master_admin yang terautentikasi)
    if (url.pathname === '/api/config' && request.method === 'GET') {
      const config = await getAppConfigFromDb(env.DB);
      const actor = await getSessionUser(request, env.DB);
      const isMaster = actor && actor.role === 'master_admin';
      const safeConfig = {
        ...config,
        telegram: isMaster
          ? {
              botToken: config.telegram?.botToken || '',
              chatId: config.telegram?.chatId || '',
              threadId: config.telegram?.threadId || '',
              configured: Boolean(config.telegram?.botToken && config.telegram?.chatId)
            }
          : {
              botToken: '',
              chatId: '',
              threadId: '',
              configured: Boolean(config.telegram?.botToken && config.telegram?.chatId)
            }
      };
      return jsonResponse({ ok: true, d1Bound: Boolean(env.DB), config: safeConfig });
    }

    // Auth endpoints backed by Cloudflare D1 (users + sessions)
    if (url.pathname === '/api/auth/register' && request.method === 'POST') {
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database D1 belum terhubung.' }, 503);
      }
      try {
        const cfg = await getAppConfigFromDb(env.DB);
        if (cfg.portal.allowSelfRegister === false) {
          return jsonResponse(
            { ok: false, error: 'Registrasi mandiri ditutup oleh Master Admin. Hubungi admin untuk pembuatan akun.' },
            403
          );
        }

        const body = await request.json();
        const fullName = String(body.fullName || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const department = String(body.department || 'Produksi').trim();
        const password = String(body.password || '');

        if (fullName.length < 2) {
          return jsonResponse({ ok: false, error: 'Nama lengkap minimal 2 karakter.' }, 400);
        }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          return jsonResponse({ ok: false, error: 'Format email tidak valid.' }, 400);
        }
        if (password.length < 6) {
          return jsonResponse({ ok: false, error: 'Kata sandi minimal 6 karakter.' }, 400);
        }

        await ensureAuthTables(env.DB);
        const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?1').bind(email).first();
        if (existing) {
          return jsonResponse({ ok: false, error: 'Email sudah terdaftar. Silakan masuk.' }, 409);
        }

        const passwordHash = await hashPassword(password);
        const inserted = await env.DB.prepare(
          "INSERT INTO users (full_name, email, department, role, status, password_hash) VALUES (?1, ?2, ?3, 'staff', 'active', ?4)"
        )
          .bind(fullName, email, department, passwordHash)
          .run();

        const userId = inserted.meta?.last_row_id;
        const token = generateToken();
        const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
        await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?1, ?2, ?3)')
          .bind(token, userId, expiresAt)
          .run();

        return jsonResponse({
          ok: true,
          token,
          user: { id: userId, fullName, email, department, role: 'staff', status: 'active' }
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/auth/login' && request.method === 'POST') {
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database D1 belum terhubung.' }, 503);
      }
      try {
        const body = await request.json();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!email || !password) {
          return jsonResponse({ ok: false, error: 'Email dan kata sandi wajib diisi.' }, 400);
        }

        await ensureAuthTables(env.DB);
        const user = await env.DB.prepare(
          'SELECT id, full_name AS fullName, email, department, role, status, password_hash AS passwordHash FROM users WHERE email = ?1'
        )
          .bind(email)
          .first();

        if (!user || !(await verifyPassword(password, user.passwordHash))) {
          return jsonResponse({ ok: false, error: 'Email atau kata sandi salah.' }, 401);
        }

        if (user.status !== 'active') {
          return jsonResponse({ ok: false, error: 'Akun Anda dinonaktifkan oleh Master Admin.' }, 403);
        }

        const token = generateToken();
        const expiresAt = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
        await env.DB.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?1, ?2, ?3)')
          .bind(token, user.id, expiresAt)
          .run();

        return jsonResponse({
          ok: true,
          token,
          user: {
            id: user.id,
            fullName: user.fullName,
            email: user.email,
            department: user.department,
            role: user.role || 'staff',
            status: user.status || 'active'
          }
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/auth/me' && request.method === 'GET') {
      if (!env.DB) {
        return jsonResponse({ ok: false, d1Bound: false }, 200);
      }
      try {
        const user = await getSessionUser(request, env.DB);
        if (!user) return jsonResponse({ ok: false, error: 'Sesi tidak valid atau berakhir.' }, 401);
        return jsonResponse({ ok: true, user });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/auth/logout' && request.method === 'POST') {
      if (env.DB) {
        const token = getBearerToken(request);
        if (token) {
          await env.DB.prepare('DELETE FROM sessions WHERE token = ?1').bind(token).run();
        }
      }
      return jsonResponse({ ok: true });
    }

    // Master Admin APIs (strictly requires role === 'master_admin')
    if (url.pathname === '/api/admin/users') {
      if (!env.DB) return jsonResponse({ ok: false, error: 'Database D1 belum terhubung.' }, 503);
      const actor = await getSessionUser(request, env.DB);
      if (!actor || actor.role !== 'master_admin') {
        return jsonResponse({ ok: false, error: 'Akses ditolak: khusus Master Admin.' }, 403);
      }

      try {
        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(
            'SELECT id, full_name AS fullName, email, department, role, status, created_at AS createdAt FROM users ORDER BY id ASC'
          ).all();
          return jsonResponse({ ok: true, users: results || [] });
        }

        if (request.method === 'POST') {
          const body = await request.json();
          const id = body.id ? Number(body.id) : null;

          if (id) {
            const role = ['master_admin', 'admin', 'staff'].includes(body.role) ? body.role : 'staff';
            const status = body.status === 'suspended' ? 'suspended' : 'active';
            const department = String(body.department || 'Produksi').trim();

            if (id === actor.id && (role !== 'master_admin' || status !== 'active')) {
              return jsonResponse({ ok: false, error: 'Tidak dapat menonaktifkan atau menurunkan role akun Master Admin sendiri.' }, 400);
            }

            await env.DB.prepare('UPDATE users SET role = ?1, status = ?2, department = ?3 WHERE id = ?4')
              .bind(role, status, department, id)
              .run();

            if (body.newPassword && String(body.newPassword).length >= 6) {
              const hash = await hashPassword(String(body.newPassword));
              await env.DB.prepare('UPDATE users SET password_hash = ?1 WHERE id = ?2').bind(hash, id).run();
            }

            if (status === 'suspended') {
              await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id).run();
            }

            return jsonResponse({ ok: true });
          }

          // Create new user directly by Master Admin
          const fullName = String(body.fullName || '').trim();
          const email = String(body.email || '').trim().toLowerCase();
          const department = String(body.department || 'Produksi').trim();
          const role = ['master_admin', 'admin', 'staff'].includes(body.role) ? body.role : 'staff';
          const password = String(body.password || '');

          if (fullName.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 6) {
            return jsonResponse({ ok: false, error: 'Nama, email valid, dan kata sandi minimal 6 karakter wajib diisi.' }, 400);
          }

          const existing = await env.DB.prepare('SELECT id FROM users WHERE email = ?1').bind(email).first();
          if (existing) {
            return jsonResponse({ ok: false, error: 'Email sudah terdaftar.' }, 409);
          }

          const hash = await hashPassword(password);
          await env.DB.prepare(
            "INSERT INTO users (full_name, email, department, role, status, password_hash) VALUES (?1, ?2, ?3, ?4, 'active', ?5)"
          )
            .bind(fullName, email, department, role, hash)
            .run();

          return jsonResponse({ ok: true });
        }

        if (request.method === 'DELETE') {
          const id = Number(url.searchParams.get('id'));
          if (!id) return jsonResponse({ ok: false, error: 'ID pengguna tidak valid.' }, 400);
          if (id === actor.id) {
            return jsonResponse({ ok: false, error: 'Tidak dapat menghapus akun Master Admin yang sedang aktif.' }, 400);
          }
          await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(id).run();
          await env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(id).run();
          return jsonResponse({ ok: true });
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    if (url.pathname === '/api/admin/config' && request.method === 'POST') {
      if (!env.DB) return jsonResponse({ ok: false, error: 'Database D1 belum terhubung.' }, 503);
      const actor = await getSessionUser(request, env.DB);
      if (!actor || actor.role !== 'master_admin') {
        return jsonResponse({ ok: false, error: 'Akses ditolak: khusus Master Admin.' }, 403);
      }

      try {
        const body = await request.json();
        const current = await getAppConfigFromDb(env.DB);
        const nextConfig = {
          portal: { ...current.portal, ...(body.portal || {}) },
          menus: Array.isArray(body.menus) ? body.menus : current.menus,
          rolePermissions: {
            admin: { ...current.rolePermissions.admin, ...(body.rolePermissions?.admin || {}) },
            staff: { ...current.rolePermissions.staff, ...(body.rolePermissions?.staff || {}) }
          },
          telegram: {
            botToken: body.telegram && typeof body.telegram.botToken === 'string' ? body.telegram.botToken.trim() : current.telegram?.botToken || '',
            chatId: body.telegram && typeof body.telegram.chatId === 'string' ? body.telegram.chatId.trim() : current.telegram?.chatId || '',
            threadId: body.telegram && typeof body.telegram.threadId === 'string' ? body.telegram.threadId.trim() : current.telegram?.threadId || ''
          },
          rmpmSettings:
            body.rmpmSettings && typeof body.rmpmSettings === 'object'
              ? body.rmpmSettings
              : current.rmpmSettings || {}
        };

        await env.DB.prepare(
          `INSERT INTO app_settings (setting_key, setting_value, updated_at)
           VALUES ('app_config', ?1, datetime('now'))
           ON CONFLICT(setting_key) DO UPDATE SET
             setting_value = excluded.setting_value,
             updated_at = datetime('now')`
        )
          .bind(JSON.stringify(nextConfig))
          .run();

        return jsonResponse({ ok: true, config: nextConfig });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // Kirim Kebutuhan ITR ke Telegram (mendukung Gambar PNG + PDF via multipart/form-data, dan Tes Koneksi via JSON)
    if (url.pathname === '/api/telegram/send-itr' && request.method === 'POST') {
      try {
        const cfg = await getAppConfigFromDb(env.DB);
        const actor = env.DB ? await getSessionUser(request, env.DB) : null;
        const isMaster = actor && actor.role === 'master_admin';
        const contentType = (request.headers.get('content-type') || '').toLowerCase();

        if (contentType.includes('multipart/form-data')) {
          const botToken = String(cfg.telegram?.botToken || '').trim();
          const rawChatId = String(cfg.telegram?.chatId || '').trim();
          const threadId = String(cfg.telegram?.threadId || '').trim();

          if (!botToken || !rawChatId) {
            return jsonResponse(
              { ok: false, error: 'Bot Token atau Chat ID Telegram belum diatur. Silakan isi di Master Admin -> Hak Akses & Portal.' },
              400
            );
          }

          const chatIds = rawChatId
            .split(/[\n,;]+/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (chatIds.length === 0) {
            return jsonResponse({ ok: false, error: 'Chat ID Telegram tujuan tidak valid.' }, 400);
          }

          const inForm = await request.formData();
          const photoFile = inForm.get('photo');
          const pdfFile = inForm.get('pdf');
          const caption = String(inForm.get('caption') || '').trim();
          const pdfCaption = String(inForm.get('pdfCaption') || '').trim();

          if (!photoFile && !pdfFile) {
            return jsonResponse({ ok: false, error: 'File gambar/PDF Form ITR tidak ditemukan.' }, 400);
          }

          const photoBuf = photoFile && typeof photoFile.arrayBuffer === 'function' ? await photoFile.arrayBuffer() : null;
          const photoName = photoFile?.name || 'Form_ITR.png';
          const pdfBuf = pdfFile && typeof pdfFile.arrayBuffer === 'function' ? await pdfFile.arrayBuffer() : null;
          const pdfName = pdfFile?.name || 'Form_ITR.pdf';

          for (const cid of chatIds) {
            if (photoBuf) {
              const fdPhoto = new FormData();
              fdPhoto.append('chat_id', cid);
              fdPhoto.append('photo', new Blob([photoBuf], { type: 'image/png' }), photoName);
              if (caption) {
                fdPhoto.append('caption', caption.slice(0, 1020));
                fdPhoto.append('parse_mode', 'HTML');
              }
              if (threadId && /^\d+$/.test(threadId)) fdPhoto.append('message_thread_id', threadId);

              const rPhoto = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
                method: 'POST',
                body: fdPhoto
              });
              const dPhoto = await rPhoto.json();
              if (!rPhoto.ok || !dPhoto.ok) {
                throw new Error(`Telegram Photo (${cid}): ${dPhoto.description || 'Gagal kirim gambar'}`);
              }
            }

            if (pdfBuf) {
              const fdPdf = new FormData();
              fdPdf.append('chat_id', cid);
              fdPdf.append('document', new Blob([pdfBuf], { type: 'application/pdf' }), pdfName);
              if (pdfCaption) {
                fdPdf.append('caption', pdfCaption.slice(0, 1020));
                fdPdf.append('parse_mode', 'HTML');
              }
              if (threadId && /^\d+$/.test(threadId)) fdPdf.append('message_thread_id', threadId);

              const rPdf = await fetch(`https://api.telegram.org/bot${botToken}/sendDocument`, {
                method: 'POST',
                body: fdPdf
              });
              const dPdf = await rPdf.json();
              if (!rPdf.ok || !dPdf.ok) {
                throw new Error(`Telegram PDF (${cid}): ${dPdf.description || 'Gagal kirim PDF'}`);
              }
            }
          }

          return jsonResponse({ ok: true, sentTo: chatIds.length, sentPhoto: Boolean(photoBuf), sentPdf: Boolean(pdfBuf) });
        }

        const body = await request.json();
        const botToken = (isMaster && body.isTest && body.botToken ? String(body.botToken) : cfg.telegram?.botToken || '').trim();
        const rawChatId = (isMaster && body.isTest && body.chatId ? String(body.chatId) : cfg.telegram?.chatId || '').trim();
        const threadId = (isMaster && body.isTest && body.threadId !== undefined ? String(body.threadId) : cfg.telegram?.threadId || '').trim();

        if (!botToken || !rawChatId) {
          return jsonResponse(
            { ok: false, error: 'Bot Token atau Chat ID Telegram belum diatur. Silakan isi di Master Admin -> Hak Akses & Portal.' },
            400
          );
        }

        const chatIds = rawChatId
          .split(/[\n,;]+/)
          .map((s) => s.trim())
          .filter(Boolean);

        if (chatIds.length === 0) {
          return jsonResponse({ ok: false, error: 'Chat ID Telegram tujuan tidak valid.' }, 400);
        }

        const escHtml = (s) =>
          String(s ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');

        const messages = [];
        if (body.isTest) {
          messages.push(
            `✅ <b>TES KONEKSI TELEGRAM BERHASIL</b>\n` +
              `Portal: <b>${escHtml(cfg.portal?.appTitle || 'Sistem ITR RMPM')}</b>\n` +
              `Unit: ${escHtml(cfg.portal?.branchName || 'Unit Produksi Makassar')}\n` +
              `Bot siap digunakan untuk mengirim daftar kebutuhan ITR.`
          );
        } else {
          const items = Array.isArray(body.items) ? body.items : [];
          if (items.length === 0) {
            return jsonResponse({ ok: false, error: 'Tidak ada item kebutuhan ITR (Final ITR > 0) untuk dikirim.' }, 400);
          }

          const header =
            `📦 <b>PERMINTAAN ITR RMPM - AGRINESIA MAKASSAR</b>\n` +
            `📅 SPK: <b>${escHtml(body.spkDateLabel || body.spkDate)}</b> (${escHtml(body.totalBox || '0 Box')})\n` +
            `📋 BOM: ${escHtml(body.bomName || 'BOM 1')}\n` +
            `📊 Stock PRD: ${escHtml(body.prdDateLabel || body.prdDate)} | WHS: ${escHtml(body.wrhDateLabel || body.wrhDate)}\n` +
            `👤 Oleh: ${escHtml(body.createdBy || 'User')}\n\n` +
            `<b>Daftar Material Perlu ITR (${items.length} item):</b>\n`;

          let currentMsg = header;
          items.forEach((it, idx) => {
            const line =
              `${idx + 1}. <code>${escHtml(it.kodeSap)}</code> ${escHtml(it.bahanBaku)}\n` +
              `   ITR: <b>${escHtml(it.finalItrText)} ${escHtml(it.satuan)}</b> | Keb: ${escHtml(it.kebutuhanText)} | PRD: ${escHtml(it.prdText)} | WHS: ${escHtml(it.wrhText)}\n`;
            if ((currentMsg + line).length > 3800) {
              messages.push(currentMsg.trim());
              currentMsg = `<b>Lanjutan Daftar ITR (${escHtml(body.spkDateLabel || body.spkDate)}):</b>\n` + line;
            } else {
              currentMsg += line;
            }
          });
          if (currentMsg.trim()) messages.push(currentMsg.trim());
        }

        const apiUrl = `https://api.telegram.org/bot${botToken}/sendMessage`;
        for (const cid of chatIds) {
          for (const text of messages) {
            const tgBody = {
              chat_id: cid,
              text,
              parse_mode: 'HTML',
              disable_web_page_preview: true
            };
            if (threadId && /^\d+$/.test(threadId)) {
              tgBody.message_thread_id = Number(threadId);
            }
            const tgResp = await fetch(apiUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(tgBody)
            });
            const tgData = await tgResp.json();
            if (!tgResp.ok || !tgData.ok) {
              throw new Error(`Telegram (${cid}): ${tgData.description || 'Gagal mengirim pesan'}`);
            }
          }
        }

        return jsonResponse({ ok: true, sentTo: chatIds.length, chunks: messages.length });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // Multi-BOM Versions API (/api/bom/versions)
    if (url.pathname === '/api/bom/versions') {
      if (!env.DB) {
        return jsonResponse({
          ok: true,
          d1Bound: false,
          versions: [{ id: 1, name: 'BOM 1 (Utama)', description: 'Resep standar produksi Makassar' }]
        });
      }
      try {
        await ensureBomTableAndSeed(env.DB);

        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(
            `SELECT v.id, v.name, v.description, v.created_at AS createdAt,
                    (SELECT COUNT(*) FROM bom b WHERE b.version_id = v.id) AS itemCount
             FROM bom_versions v
             ORDER BY v.id ASC`
          ).all();
          return jsonResponse({ ok: true, d1Bound: true, versions: results || [] });
        }

        if (request.method === 'POST') {
          const body = await request.json();
          const name = String(body.name || '').trim();
          const description = String(body.description || '').trim();
          const cloneFromId = body.cloneFromId ? Number(body.cloneFromId) : null;

          if (!name) return jsonResponse({ ok: false, error: 'Nama versi BOM wajib diisi (mis: BOM 2).' }, 400);

          const inserted = await env.DB.prepare(
            'INSERT INTO bom_versions (name, description) VALUES (?1, ?2)'
          )
            .bind(name, description)
            .run();
          const newVersionId = inserted.meta?.last_row_id;

          if (cloneFromId && newVersionId) {
            await env.DB.prepare(
              `INSERT INTO bom (version_id, varian_kue, bahan_baku, satuan, qty_per_box)
               SELECT ?1, varian_kue, bahan_baku, satuan, qty_per_box FROM bom WHERE version_id = ?2`
            )
              .bind(newVersionId, cloneFromId)
              .run();
          }

          return jsonResponse({ ok: true, id: newVersionId, name });
        }

        if (request.method === 'PUT') {
          const body = await request.json();
          const id = Number(body.id);
          const name = String(body.name || '').trim();
          if (!id || !name) {
            return jsonResponse({ ok: false, error: 'ID dan nama versi BOM baru wajib diisi.' }, 400);
          }
          const dup = await env.DB.prepare('SELECT id FROM bom_versions WHERE LOWER(name) = LOWER(?1) AND id != ?2')
            .bind(name, id)
            .first();
          if (dup) {
            return jsonResponse({ ok: false, error: `Nama versi "${name}" sudah dipakai versi lain.` }, 409);
          }
          await env.DB.prepare('UPDATE bom_versions SET name = ?1 WHERE id = ?2').bind(name, id).run();
          return jsonResponse({ ok: true, id, name });
        }

        if (request.method === 'DELETE') {
          const id = Number(url.searchParams.get('id'));
          if (!id) return jsonResponse({ ok: false, error: 'ID versi BOM tidak valid.' }, 400);
          const countRow = await env.DB.prepare('SELECT COUNT(*) AS total FROM bom_versions').first();
          if (Number(countRow?.total || 0) <= 1) {
            return jsonResponse({ ok: false, error: 'Minimal harus ada 1 versi BOM aktif.' }, 400);
          }
          await env.DB.prepare('DELETE FROM bom WHERE version_id = ?1').bind(id).run();
          await env.DB.prepare('DELETE FROM bom_versions WHERE id = ?1').bind(id).run();
          return jsonResponse({ ok: true });
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 1. GET /api/bom?versionId=1 -> Ambil data BOM per versi dari Cloudflare D1 Database
    if (url.pathname === '/api/bom' && request.method === 'GET') {
      const versionId = Number(url.searchParams.get('versionId')) || 1;
      if (!env.DB) {
        return jsonResponse({
          ok: true,
          source: 'cloudflare_worker_seed',
          d1Bound: false,
          versionId: 1,
          count: INITIAL_BOM_SEED.length,
          rows: INITIAL_BOM_SEED.map((item, idx) => ({ id: idx + 1, versionId: 1, ...item }))
        });
      }

      try {
        await ensureBomTableAndSeed(env.DB);
        const { results } = await env.DB.prepare(
          `SELECT
            id,
            version_id AS versionId,
            varian_kue AS varianKue,
            bahan_baku AS bahanBaku,
            satuan,
            qty_per_box AS qtyPerBox,
            updated_at AS updatedAt
          FROM bom
          WHERE version_id = ?1
          ORDER BY varian_kue ASC, bahan_baku ASC`
        )
          .bind(versionId)
          .all();

        return jsonResponse({
          ok: true,
          source: 'cloudflare_d1',
          d1Bound: true,
          versionId,
          count: results.length,
          rows: results
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 2. POST /api/bom/sync -> Tarik ulang BOM dari Google Sheets ke versi BOM terpilih di Cloudflare D1
    if (url.pathname === '/api/bom/sync' && request.method === 'POST') {
      try {
        let versionId = 1;
        try {
          const body = await request.json();
          if (body?.versionId) versionId = Number(body.versionId) || 1;
        } catch (e) {}

        const freshBom = await fetchLiveBomFromGoogleSheet();
        if (freshBom.length === 0) {
          return jsonResponse({ ok: false, error: 'Data BOM dari Google Sheets kosong' }, 400);
        }

        if (env.DB) {
          await ensureBomTableAndSeed(env.DB);
          await env.DB.prepare('DELETE FROM bom WHERE version_id = ?1').bind(versionId).run();
          await insertBomBatch(env.DB, freshBom, versionId);

          const { results } = await env.DB.prepare(
            `SELECT
              id,
              version_id AS versionId,
              varian_kue AS varianKue,
              bahan_baku AS bahanBaku,
              satuan,
              qty_per_box AS qtyPerBox,
              updated_at AS updatedAt
            FROM bom
            WHERE version_id = ?1
            ORDER BY varian_kue ASC, bahan_baku ASC`
          )
            .bind(versionId)
            .all();

          return jsonResponse({
            ok: true,
            source: 'cloudflare_d1',
            d1Bound: true,
            versionId,
            syncedCount: results.length,
            rows: results
          });
        }

        return jsonResponse({
          ok: true,
          source: 'google_sheets_direct',
          d1Bound: false,
          versionId,
          syncedCount: freshBom.length,
          rows: freshBom.map((item, idx) => ({ id: idx + 1, versionId, ...item }))
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // Bulk Import BOM dari file CSV Web (/api/bom/import)
    if (url.pathname === '/api/bom/import' && request.method === 'POST') {
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Database D1 belum terhubung.' }, 503);
      }
      try {
        const body = await request.json();
        const versionId = Number(body.versionId) || 1;
        const replaceAll = body.replaceAll !== false;
        const items = Array.isArray(body.items) ? body.items : [];

        const validItems = items
          .map((it) => ({
            varianKue: String(it.varianKue || '').trim().toUpperCase(),
            bahanBaku: String(it.bahanBaku || '').trim().toUpperCase(),
            satuan: String(it.satuan || 'KG').trim().toUpperCase(),
            qtyPerBox: Number(it.qtyPerBox) || 0
          }))
          .filter((it) => it.varianKue && it.bahanBaku && it.qtyPerBox > 0);

        if (validItems.length === 0) {
          return jsonResponse({ ok: false, error: 'Tidak ada baris BOM valid untuk diimport.' }, 400);
        }

        await ensureBomTableAndSeed(env.DB);
        if (replaceAll) {
          await env.DB.prepare('DELETE FROM bom WHERE version_id = ?1').bind(versionId).run();
        }
        await insertBomBatch(env.DB, validItems, versionId);

        return jsonResponse({ ok: true, importedCount: validItems.length, versionId });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 3. POST /api/bom -> Tambah / Update baris resep BOM pada versi terpilih di Cloudflare D1
    if (url.pathname === '/api/bom' && request.method === 'POST') {
      if (!env.DB) {
        return jsonResponse(
          { ok: false, error: 'Hubungkan D1 Database (binding: DB) di Cloudflare untuk menyimpan perubahan.' },
          400
        );
      }
      try {
        const body = await request.json();
        const id = body.id ? Number(body.id) : null;
        const versionId = Number(body.versionId) || 1;
        const varianKue = String(body.varianKue || '').trim().toUpperCase();
        const bahanBaku = String(body.bahanBaku || '').trim().toUpperCase();
        const satuan = String(body.satuan || 'KG').trim().toUpperCase();
        const qtyPerBox = Number(body.qtyPerBox) || 0;

        if (!varianKue || !bahanBaku || qtyPerBox <= 0) {
          return jsonResponse({ ok: false, error: 'Varian Kue, Bahan Baku, dan Qty > 0 wajib diisi.' }, 400);
        }

        await ensureBomTableAndSeed(env.DB);

        if (id) {
          await env.DB.prepare(
            `UPDATE bom
             SET varian_kue = ?1, bahan_baku = ?2, satuan = ?3, qty_per_box = ?4, updated_at = datetime('now')
             WHERE id = ?5`
          )
            .bind(varianKue, bahanBaku, satuan, qtyPerBox, id)
            .run();
        } else {
          await env.DB.prepare(
            `INSERT INTO bom (version_id, varian_kue, bahan_baku, satuan, qty_per_box)
             VALUES (?1, ?2, ?3, ?4, ?5)`
          )
            .bind(versionId, varianKue, bahanBaku, satuan, qtyPerBox)
            .run();
        }

        return jsonResponse({ ok: true });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 4. DELETE /api/bom?id=... -> Hapus baris BOM di Cloudflare D1
    if (url.pathname === '/api/bom' && request.method === 'DELETE') {
      if (!env.DB) {
        return jsonResponse({ ok: false, error: 'Binding D1 (DB) belum aktif.' }, 400);
      }
      try {
        const id = Number(url.searchParams.get('id'));
        if (!id) return jsonResponse({ ok: false, error: 'ID tidak valid' }, 400);
        await env.DB.prepare('DELETE FROM bom WHERE id = ?1').bind(id).run();
        return jsonResponse({ ok: true });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 5. GET, POST, DELETE /api/spk -> Input & Simpan Jadwal SPK Produksi di Cloudflare D1
    if (url.pathname === '/api/spk') {
      if (!env.DB) {
        return jsonResponse({
          ok: true,
          d1Bound: false,
          schedules: {},
          message: 'Binding D1 (DB) belum aktif.'
        });
      }

      try {
        await env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS spk_produksi (
            spk_date TEXT NOT NULL,
            varian_kue TEXT NOT NULL,
            qty_box REAL NOT NULL DEFAULT 0,
            updated_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (spk_date, varian_kue)
          )`
        ).run();

        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(
            `SELECT
              spk_date AS spkDate,
              varian_kue AS varianKue,
              qty_box AS qtyBox,
              updated_at AS updatedAt
            FROM spk_produksi
            ORDER BY spk_date DESC, varian_kue ASC`
          ).all();

          // Kelompokkan per tanggal: { "2026-11-09": { "LAPIS TRIPLE CHOCOLATE": 1260, ... } }
          const schedules = {};
          for (const row of results || []) {
            if (!schedules[row.spkDate]) {
              schedules[row.spkDate] = {};
            }
            schedules[row.spkDate][row.varianKue] = Number(row.qtyBox) || 0;
          }

          return jsonResponse({
            ok: true,
            d1Bound: true,
            schedules,
            rows: results || []
          });
        }

        if (request.method === 'POST') {
          const body = await request.json();
          const spkDate = String(body.spkDate || '').trim();
          const items = Array.isArray(body.items) ? body.items : [];

          if (!/^\d{4}-\d{2}-\d{2}$/.test(spkDate)) {
            return jsonResponse({ ok: false, error: 'Format Tanggal SPK harus YYYY-MM-DD' }, 400);
          }

          const stmts = [
            env.DB.prepare('DELETE FROM spk_produksi WHERE spk_date = ?1').bind(spkDate)
          ];

          for (const item of items) {
            const varianKue = String(item.varianKue || '').trim().toUpperCase();
            const qtyBox = Number(item.qtyBox) || 0;
            if (varianKue && qtyBox >= 0) {
              stmts.push(
                env.DB.prepare(
                  `INSERT INTO spk_produksi (spk_date, varian_kue, qty_box, updated_at)
                   VALUES (?1, ?2, ?3, datetime('now'))`
                ).bind(spkDate, varianKue, qtyBox)
              );
            }
          }

          await env.DB.batch(stmts);
          return jsonResponse({ ok: true, spkDate, savedCount: items.length });
        }

        if (request.method === 'DELETE') {
          const spkDate = String(url.searchParams.get('date') || '').trim();
          if (!spkDate) {
            return jsonResponse({ ok: false, error: 'Parameter date wajib diisi' }, 400);
          }
          await env.DB.prepare('DELETE FROM spk_produksi WHERE spk_date = ?1').bind(spkDate).run();
          return jsonResponse({ ok: true, deletedDate: spkDate });
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 6. GET, POST, DELETE /api/itr-history -> History Permintaan ITR per Tanggal di Cloudflare D1
    if (url.pathname === '/api/itr-history') {
      if (!env.DB) {
        return jsonResponse({ ok: true, d1Bound: false, records: [] });
      }
      try {
        await env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS itr_requests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            spk_date TEXT NOT NULL,
            bom_name TEXT NOT NULL,
            prd_date TEXT NOT NULL,
            wrh_date TEXT NOT NULL,
            total_items INTEGER NOT NULL DEFAULT 0,
            need_itr_count INTEGER NOT NULL DEFAULT 0,
            created_by TEXT NOT NULL DEFAULT 'User',
            items_json TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now'))
          )`
        ).run();

        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(
            `SELECT
              id,
              spk_date AS spkDate,
              bom_name AS bomName,
              prd_date AS prdDate,
              wrh_date AS wrhDate,
              total_items AS totalItems,
              need_itr_count AS needItrCount,
              created_by AS createdBy,
              items_json AS itemsJson,
              created_at AS createdAt
            FROM itr_requests
            ORDER BY spk_date DESC, id DESC
            LIMIT 100`
          ).all();
          const records = (results || []).map((r) => ({
            ...r,
            items: (() => {
              try { return JSON.parse(r.itemsJson || '[]'); } catch (e) { return []; }
            })()
          }));
          return jsonResponse({ ok: true, d1Bound: true, records });
        }

        if (request.method === 'POST') {
          const body = await request.json();
          const spkDate = String(body.spkDate || '').trim();
          const bomName = String(body.bomName || 'BOM 1').trim();
          const prdDate = String(body.prdDate || '').trim();
          const wrhDate = String(body.wrhDate || '').trim();
          const createdBy = String(body.createdBy || 'User').trim();
          const items = Array.isArray(body.items) ? body.items : [];
          const needItrCount = items.filter((it) => Number(it.finalItr) > 0).length;

          if (!spkDate || items.length === 0) {
            return jsonResponse({ ok: false, error: 'Data permintaan ITR tidak boleh kosong.' }, 400);
          }

          const existingRow = await env.DB.prepare(
            'SELECT id FROM itr_requests WHERE spk_date = ?1 ORDER BY id DESC LIMIT 1'
          )
            .bind(spkDate)
            .first();

          if (existingRow && existingRow.id) {
            await env.DB.prepare(
              `UPDATE itr_requests
               SET bom_name = ?1, prd_date = ?2, wrh_date = ?3, total_items = ?4, need_itr_count = ?5, created_by = ?6, items_json = ?7, created_at = datetime('now')
               WHERE id = ?8`
            )
              .bind(bomName, prdDate, wrhDate, items.length, needItrCount, createdBy, JSON.stringify(items), existingRow.id)
              .run();
            return jsonResponse({ ok: true, id: existingRow.id, updated: true });
          }

          const inserted = await env.DB.prepare(
            `INSERT INTO itr_requests (spk_date, bom_name, prd_date, wrh_date, total_items, need_itr_count, created_by, items_json)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
          )
            .bind(spkDate, bomName, prdDate, wrhDate, items.length, needItrCount, createdBy, JSON.stringify(items))
            .run();

          return jsonResponse({ ok: true, id: inserted.meta?.last_row_id, updated: false });
        }

        if (request.method === 'DELETE') {
          const id = Number(url.searchParams.get('id'));
          if (!id) return jsonResponse({ ok: false, error: 'ID history tidak valid.' }, 400);
          await env.DB.prepare('DELETE FROM itr_requests WHERE id = ?1').bind(id).run();
          return jsonResponse({ ok: true });
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 5. GET & POST /api/actuals -> Simpan & muat realisasi Aktual ITR di Cloudflare D1
    if (url.pathname === '/api/actuals' && env.DB) {
      try {
        await env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS itr_actuals (
            spk_date TEXT NOT NULL,
            kode_sap TEXT NOT NULL,
            actual_val TEXT NOT NULL,
            updated_at TEXT DEFAULT (datetime('now')),
            PRIMARY KEY (spk_date, kode_sap)
          )`
        ).run();

        if (request.method === 'GET') {
          const { results } = await env.DB.prepare(
            'SELECT spk_date AS spkDate, kode_sap AS kodeSap, actual_val AS actualVal FROM itr_actuals'
          ).all();
          const map = {};
          for (const r of results || []) {
            map[`${r.spkDate}__${r.kodeSap}`] = r.actualVal;
          }
          return jsonResponse({ ok: true, actuals: map });
        }

        if (request.method === 'POST') {
          const body = await request.json();
          const spkDate = String(body.spkDate || '').trim();
          const kodeSap = String(body.kodeSap || '').trim().toUpperCase();
          const actualVal = String(body.actualVal ?? '').trim();

          if (!spkDate || !kodeSap) {
            return jsonResponse({ ok: false, error: 'spkDate dan kodeSap wajib diisi' }, 400);
          }

          if (actualVal === '') {
            await env.DB.prepare('DELETE FROM itr_actuals WHERE spk_date = ?1 AND kode_sap = ?2')
              .bind(spkDate, kodeSap)
              .run();
          } else {
            await env.DB.prepare(
              `INSERT INTO itr_actuals (spk_date, kode_sap, actual_val, updated_at)
               VALUES (?1, ?2, ?3, datetime('now'))
               ON CONFLICT(spk_date, kode_sap) DO UPDATE SET
                 actual_val = excluded.actual_val,
                 updated_at = datetime('now')`
            )
              .bind(spkDate, kodeSap, actualVal)
              .run();
          }
          return jsonResponse({ ok: true });
        }
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 500);
      }
    }

    // 5. Endpoint proxy cepat ke Google Sheets (bebas timeout/CORS browser)
    if (url.pathname === '/api/sheet') {
      try {
        const sheetId = url.searchParams.get('id') || MAIN_SPREADSHEET_ID;
        const sheetName = url.searchParams.get('sheet') || 'KEBUTUHAN RMPM';
        const range = url.searchParams.get('range') || '';
        let targetUrl = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:json&sheet=${encodeURIComponent(sheetName)}`;
        if (range) targetUrl += `&range=${encodeURIComponent(range)}`;

        const resp = await fetch(targetUrl);
        const text = await resp.text();
        return new Response(text, {
          status: resp.status,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            ...CORS_HEADERS,
            'Cache-Control': 'no-store'
          }
        });
      } catch (err) {
        return jsonResponse({ ok: false, error: err.message }, 502);
      }
    }

    // Layani file statis (index.html, styles.css, app.js)
    return env.ASSETS.fetch(request);
  }
};
