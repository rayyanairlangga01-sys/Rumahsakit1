const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./rs_triage.db');

// Inisialisasi tabel-tabel secara otomatis saat server berjalan
db.serialize(() => {
    // 1. Tabel Users (Untuk Registrasi dan Login)
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        nik TEXT UNIQUE NOT NULL,
        nama TEXT NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'pasien' -- 'pasien' atau 'dokter'
    )`);

    // 2. Tabel Triage & Rekam Medis Digital
    db.run(`CREATE TABLE IF NOT EXISTS triage_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        keluhan TEXT NOT NULL,
        kategori TEXT NOT NULL, -- 'Gawat Darurat' atau 'Non Darurat'
        tujuan TEXT NOT NULL,   -- 'IGD - Prioritas 1' atau 'Poli Klinik Umum'
        status TEXT DEFAULT 'Menunggu', -- 'Menunggu', 'Diperiksa', 'Selesai'
        resep TEXT,
        FOREIGN KEY(user_id) REFERENCES users(id)
    )`);

    // 3. Tabel Antrian Dinamis
    db.run(`CREATE TABLE IF NOT EXISTS queues (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        triage_id INTEGER,
        nomor_antrian TEXT NOT NULL,
        waktu_estimasi TEXT,
        FOREIGN KEY(triage_id) REFERENCES triage_logs(id)
    )`);
});

module.exports = db;
