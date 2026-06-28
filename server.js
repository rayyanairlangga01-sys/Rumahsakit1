const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('./database');
const path = require('path');

const app = express();
const JWT_SECRET = 'SUPER_SECRET_KEY_KAMI_123';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ==========================================
// 1. API AUTHENTICATION (REGISTRASI & LOGIN)
// ==========================================

app.post('/api/register', async (req, res) => {
    const { nik, nama, password, role } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        const query = `INSERT INTO users (nik, nama, password, role) VALUES (?, ?, ?, ?)`;
        
        db.run(query, [nik, nama, hashedPassword, role || 'pasien'], function(err) {
            if (err) {
                return res.status(400).json({ error: 'NIK sudah terdaftar atau data tidak valid.' });
            }
            res.json({ success: true, message: 'Registrasi berhasil!' });
        });
    } catch (e) {
        res.status(500).json({ error: 'Terjadi kesalahan server.' });
    }
});

app.post('/api/login', (req, res) => {
    const { nik, password } = req.body;
    db.get(`SELECT * FROM users WHERE nik = ?`, [nik], async (err, user) => {
        if (err || !user) return res.status(400).json({ error: 'User tidak ditemukan.' });
        
        const validPassword = await bcrypt.compare(password, user.password);
        if (!validPassword) return res.status(400).json({ error: 'Password salah.' });

        // Buat token akses JWT
        const token = jwt.sign({ id: user.id, nama: user.nama, role: user.role }, JWT_SECRET, { expiresIn: '2h' });
        res.json({ success: true, token, role: user.role, nama: user.nama });
    });
});

// Middleware untuk proteksi rute API
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.sendStatus(401);

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
}

// ==========================================
// 2. API AI TRIAGE SYSTEM & ANTRIAN
// ==========================================

app.post('/api/triage', authenticateToken, (req, res) => {
    const { keluhan } = req.body;
    const textLower = keluhan.toLowerCase();

    // Algoritma AI Triage: Pengecekan Kata Kunci Kritis
    const kataKunciGawat = ['sesak', 'nyeri dada', 'jantung', 'pendarahan', 'kecelakaan', 'pingsan', 'kejang', 'stroke'];
    let isGawat = false;

    for (let keyword of kataKunciGawat) {
        if (textLower.includes(keyword)) {
            isGawat = true;
            break;
        }
    }

    const kategori = isGawat ? 'Gawat Darurat' : 'Non Darurat';
    const tujuan = isGawat ? 'IGD - Prioritas 1' : 'Poli Klinik Umum';

    // Simpan ke Rekam Medis Digital (triage_logs)
    const queryLog = `INSERT INTO triage_logs (user_id, keluhan, kategori, tujuan) VALUES (?, ?, ?, ?)`;
    db.run(queryLog, [req.user.id, keluhan, kategori, tujuan], function(err) {
        if (err) return res.status(500).json({ error: 'Gagal memproses data.' });
        
        const triageId = this.lastID;

        if (isGawat) {
            // Jalur Cepat IGD: Tanpa nomor antrian reguler, langsung lolos validasi perawat
            db.run(`INSERT INTO queues (triage_id, nomor_antrian, waktu_estimasi) VALUES (?, ?, ?)`, 
                [triageId, 'IGD-FASTTRACK', 'Segera'], () => {
                res.json({ kategori, tujuan, nomor_antrian: 'IGD-FASTTRACK', estimasi: 'Segera' });
            });
        } else {
            // Jalur Poli Umum: Hitung nomor antrian berjalan
            db.get(`SELECT COUNT(*) as count FROM triage_logs WHERE kategori = 'Non Darurat'`, (err, row) => {
                const totalPoli = row ? row.count : 1;
                const nomorAntrian = `POLI-${100 + totalPoli}`;
                const estimasiMenit = totalPoli * 10; // Estimasi dinamis 10 menit per pasien

                db.run(`INSERT INTO queues (triage_id, nomor_antrian, waktu_estimasi) VALUES (?, ?, ?)`,
                    [triageId, nomorAntrian, `${estimasiMenit} Menit`], () => {
                    res.json({ kategori, tujuan, nomor_antrian: nomorAntrian, estimasi: `${estimasiMenit} Menit` });
                });
            });
        }
    });
});

// Endpoint Dashboard Dokter (Membaca rekam medis digital)
app.get('/api/dokter/pasien', authenticateToken, (req, res) => {
    if (req.user.role !== 'dokter') return res.status(403).json({ error: 'Akses ditolak.' });
    
    const query = `
        SELECT triage_logs.id, users.nama, users.nik, triage_logs.keluhan, triage_logs.kategori, triage_logs.tujuan, triage_logs.status 
        FROM triage_logs 
        JOIN users ON triage_logs.user_id = users.id
        WHERE triage_logs.status != 'Selesai'
    `;
    db.all(query, [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Gagal mengambil data.' });
        res.json(rows);
    });
});

// Endpoint untuk menyelesaikan penanganan pasien
app.post('/api/dokter/selesai/:id', authenticateToken, (req, res) => {
    if (req.user.role !== 'dokter') return res.status(403).json({ error: 'Akses ditolak.' });
    
    const { id } = req.params;
    db.run(`UPDATE triage_logs SET status = 'Selesai' WHERE id = ?`, [id], function(err) {
        if (err) return res.status(500).json({ error: 'Gagal update status.' });
        res.json({ success: true, message: 'Pasien telah ditangani.' });
    });
});

// Endpoint untuk menyelesaikan pemeriksaan & membuat resep/tagihan
app.post('/api/dokter/selesai/:id', authenticateToken, (req, res) => {
    const { id } = req.params;
    const { resep, total_biaya } = req.body; // Dokter input resep dan harga

    const query = `UPDATE triage_logs SET status = 'Selesai', resep = ?, total_biaya = ? WHERE id = ?`;
    db.run(query, [resep, total_biaya, id], function(err) {
        if (err) return res.status(500).json({ error: 'Gagal memproses resep.' });
        res.json({ success: true, message: 'Resep dikirim ke farmasi & tagihan dibuat.' });
    });
});

// Endpoint untuk pasien mengambil data tagihan
app.get('/api/pasien/tagihan', authenticateToken, (req, res) => {
    db.get(`SELECT * FROM triage_logs WHERE user_id = ? AND status = 'Selesai' ORDER BY id DESC LIMIT 1`, 
    [req.user.id], (err, row) => {
        if (err || !row) return res.status(404).json({ error: 'Tidak ada tagihan aktif.' });
        res.json(row);
    });
});

const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Saat ada pasien baru triage, kasih tau dokter
app.post('/api/triage', authenticateToken, (req, res) => {
    // ... (kode lama kamu) ...
    db.run(queryLog, [req.user.id, keluhan, kategori, tujuan], function(err) {
        // ...
        io.emit('new_queue', { message: 'Ada pasien baru!' }); // <-- BARIS INI PENTING
        res.json({ ... });
    });
});

// Jalankan server pakai server.listen, BUKAN app.listen
server.listen(3000, () => console.log('Server mantap di http://localhost:3000'));