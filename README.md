# QRCam

Scan QR Code, barcode belanja, dan kode lain lewat kamera atau foto. Setiap hasil masuk riwayat, bisa disalin, dan link dibuka di tab baru.

Situs: https://amatu-id.github.io/qrcam/

- Terbaca: QR Code, Micro QR, rMQR, Data Matrix, Aztec, PDF417, MicroPDF417, EAN-13/8, UPC-A/E, ISBN, GS1 DataBar, Code 128/39/93, ITF, Codabar, Telepen, DX Film Edge. MaxiCode hanya dari gambar yang bersih dan tegak.
- Isi dikenali otomatis: link, nomor produk, Wi-Fi, QRIS, kontak, email, telepon, SMS, lokasi, acara.
- Semua pembacaan terjadi di perangkat. Gambar kamera tidak dikirim ke mana pun.

## Berkas

- `index.html`, `app.css`, `app.js`: halaman, kamera, hasil, riwayat.
- `parse.js`: mengenali isi kode, menggabungkan riwayat antarperangkat, CSV.
- `worker.js`: pembaca kode di luar thread utama.
- `zxing/`: [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) 3.1.9 (MIT), pembaca ZXing C++.

Tanpa proses build. Naikkan `?v=` di `index.html` (dan `worker.js?v=` di `app.js`) setiap mengubah js/css.

Data: `qrcam.hist`, `qrcam.del` (penanda hapus), `qrcam.prefs` di localStorage, disinkronkan per akun oleh `/amatu.js`. Kamera pilihan (`pt.qrcam.cam`) tetap di perangkat.
