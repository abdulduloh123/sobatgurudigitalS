# Panduan mudah: Samples dari Google Drive

**Samples** memungkinkan Admin dan Staff menjelajahi **folder & semua jenis file** di Google Drive secara **in-house di website** (cari, pratinjau, dan unduh langsung tanpa membuka Google Drive).

- Jenis file yang didukung: **semua file** (Word DOCX/DOC, PDF, Excel, PowerPoint, Google Docs/Sheets/Slides, gambar, ZIP, dll.). Dokumen Word & Google Docs otomatis dibaca isinya untuk pratinjau cuplikan teks.
- **Akses Staff (default tersembunyi):** semua folder dan file baru otomatis **tersembunyi dari role Staff (`cs`)** sampai Admin mengaktifkannya. Admin bisa mengatur tampil/sembunyi **per folder, per subfolder, maupun per file satuan** di tab **Folder & Cari** atau **Kelola & Akses**.
- Admin dan Staff memakai **login dashboard yang sama**. Setelah login dashboard, klik **Samples** di menu; tidak perlu login lagi.

> Jangan pernah menempelkan private key ke chat, variabel yang diawali `VITE_`, atau GitHub.

## 1. Siapkan akses Google Drive

1. Pastikan **Google Drive API** aktif di Google Cloud project yang sama dengan Firebase.
2. Bagikan folder utama sampel kepada alamat pada variabel `FIREBASE_CLIENT_EMAIL` dengan akses **Viewer / Pelihat**.
3. Salin ID folder dari alamat Google Drive. Contoh, pada `drive.google.com/drive/folders/ABC123`, ID foldernya adalah `ABC123`.

Bagikan ke service account **hanya folder sampel ini**. Pencarian memakai semua file yang bisa dibuka service account, lalu server menyaring hanya file di dalam folder sampel.

## 2. Pastikan variabel server di Vercel

Di **Settings → Environment Variables** (Production):

- `FIREBASE_PROJECT_ID` — untuk project ini `sobatguru-digital`.
- `FIREBASE_CLIENT_EMAIL` — alamat service account Firebase Admin.
- `FIREBASE_PRIVATE_KEY` — private key service account yang sama. Jika satu baris, baris baru ditulis `\n`.
- `DRIVE_ROOT_FOLDER_ID` — ID folder Google Drive dari langkah 1.

Setelah mengubah variabel, jalankan **Redeploy**.

## 3. Admin: siapkan pencarian (sekali di awal)

1. Login dashboard sebagai admin, klik **Samples**, lalu buka tab **Kelola pencarian**.
2. Tekan **Siapkan pencarian** dan biarkan halaman terbuka. Sistem akan:
   - membersihkan data persetujuan lama (`driveSamples`),
   - memindai semua folder,
   - membaca isi setiap dokumen Word agar cuplikan muncul cepat,
   - menyusun daftar folder untuk filter.
3. Untuk ribuan file, proses ini bisa memakan waktu beberapa menit. Jika halaman tertutup atau koneksi putus, tekan tombolnya lagi — proses lanjut dari titik terakhir.
4. Jalankan **Perbarui pencarian** setelah menambah atau mengubah banyak file. Hanya file baru atau yang berubah yang dibaca ulang.

File yang baru diunggah tetap bisa dicari sebelum diperbarui (dibaca saat pertama kali muncul di hasil), tetapi filter folder baru ikut setelah diperbarui.

## 4. CS: cari dan unduh

1. Login dashboard, klik **Samples**.
2. Ketik materi yang dicari. Hasil muncul otomatis saat berhenti mengetik.
   - **Frasa persis** tampil paling atas, lalu dokumen yang memuat **semua kata**. Kata di nama file dan nama folder ikut dihitung.
   - `kelas 7` dan `kelas VII` dianggap sama (begitu juga `bab`, `semester`, `tema`). Dokumen yang jelas untuk kelas lain turun ke bawah.
   - Jika hasilnya sedikit, ikut ditampilkan dokumen yang memuat **sebagian kata**.
3. Saring per folder (misalnya SD / SMP) dengan tombol di bawah kotak pencarian, atau klik nama folder pada hasil.
4. **Lihat semua cuplikan** untuk membaca semua bagian yang cocok sebelum mengunduh.
5. Isi **nama guru** (opsional) agar tercatat di log, lalu tekan **Unduh**.

Pintasan: tekan `/` untuk langsung mengetik, `Esc` untuk menghapus. Alamat halaman menyimpan kata pencarian, jadi link hasil bisa dibagikan ke CS lain.

## 5. Admin: log unduhan

Tab **Log unduhan** menampilkan 500 unduhan terakhir (siapa, file apa, untuk guru siapa, kata pencariannya), file yang paling sering diunduh, **pencarian tanpa hasil**, dan tombol **Unduh CSV**.

## Jika belum berhasil

- **Hasil kosong padahal file ada:** periksa ejaan; Google Drive butuh beberapa menit untuk mengindeks file yang baru diunggah.
- **Folder tidak bisa dibaca:** pastikan folder dibagikan ke `FIREBASE_CLIENT_EMAIL` sebagai Viewer dan `DRIVE_ROOT_FOLDER_ID` benar.
- **Ada file "gagal dibaca":** biasanya file rusak, dikunci kata sandi, atau lebih dari 40 MB. File tetap bisa ditemukan dan diunduh, hanya tanpa cuplikan. Perbaiki filenya lalu tekan **Coba baca ulang**.
- **Proses persiapan macet atau ID folder diganti:** tekan **Atur ulang proses**, lalu **Siapkan pencarian** lagi.
- **Server memberi error 500:** buka **Vercel → Logs** untuk endpoint yang gagal.

## Catatan teknis

- Pencarian memakai indeks teks lengkap Google Drive (`fullText contains`, maksimal 500 file per kueri) ditambah nama file dan folder dari katalog. Peringkat dihitung untuk semua kandidat sebelum dibagi per halaman. Cuplikan dibuat server dari teks dokumen yang disimpan di Firestore, diperbarui otomatis bila file berubah.
- Setiap file punya satu dokumen di `sampleFiles` (data file + teks + status baca). `sampleTexts` hanya berisi teks lama yang masih dipakai sampai filenya berubah. Ringkasan katalog ada di `sampleIndex`, dan hitungan pencarian tanpa hasil di `sampleSearchMisses`. Semua data Samples hanya diakses server.
- Hemat kuota: persiapan pertama ±1,5 tulis per dokumen; **Perbarui pencarian** hanya menulis dokumen yang baru atau berubah (puluhan tulis untuk ribuan file), dan membaca ±1 kali per dokumen.
- Jika kuota harian Firebase habis, layar menampilkan pesan kuota; tekan tombolnya lagi setelah kuota pulih dan proses lanjut dari titik terakhir.
- File berukuran sangat besar dapat terkena batas ukuran respons serverless Vercel saat diunduh.
