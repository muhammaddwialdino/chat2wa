# chat2wa

Konversi ekspor chat berformat JSONL (satu objek JSON per baris) menjadi log chat
teks gaya WhatsApp yang rapi, satu pesan per baris, lengkap dengan header hari,
nama pengirim, timestamp, dan kutipan balasan.

Dibuat untuk membersihkan dump chat mentah (mis. hasil ekspor aplikasi) menjadi
teks yang mudah dibaca, di-`grep`, atau di-`diff`.

## Fitur

- Menerima **JSONL** (satu JSON per baris) maupun **satu array JSON** — auto-deteksi.
- Deduplikasi berdasarkan `msg_id` / `mid` (fallback ke kombinasi field).
- Urut berdasarkan timestamp (`server_ts` epoch, fallback `server_time` ISO).
- Deteksi otomatis epoch **detik vs milidetik**.
- Offset zona waktu via `--tz` (mis. `--tz 7` untuk WIB).
- Ringkas kutipan balasan (`reply_info`) dengan batas panjang `--quote-limit`.
- Label lokal untuk media: `[gambar]`, `[stiker]`, `[audio]`, `[video]`,
  `[dokumen]`, `[lokasi]`, `[kontak]`, `[panggilan N]`.
- Baca dari file **atau stdin** (`-`).
- Tulis atomik ke file output (`.tmp` → `rename`) agar tidak korup bila proses mati.
- Error ramah + exit code konsisten (cocok untuk skrip otomasi).

## Kebutuhan

- Node.js 14+ (tidak ada dependensi eksternal).

## Instalasi

```bash
# clone / unduh, lalu langsung jalankan
chmod +x chat2wa.js
node chat2wa.js --help
```

Opsional, jadikan command global:

```bash
npm link          # butuh package.json
# atau
ln -s "$PWD/chat2wa.js" /usr/local/bin/chat2wa
```

## Penggunaan

```
node chat2wa.js <input|-> [-o out.txt]
       [--tz <jam>] [--quote-limit <N>]
```

| Opsi | Nilai | Default | Keterangan |
|---|---|---|---|
| `<input>` | path \| `-` | — | File JSONL/JSON array, atau `-` untuk stdin. **Wajib.** |
| `-o`, `--output` | path | stdout | Tulis hasil ke file (atomik). |
| `--tz` | `-14..14` | `0` | Offset zona waktu dalam jam. Boleh desimal (`7.5`). |
| `--quote-limit` | bulat `≥ 0` | `0` | Batas karakter kutipan balasan; `0` = tanpa batas. |
| `-h`, `--help` | — | — | Tampilkan bantuan. |

Opsi juga menerima bentuk `--opt=value` (mis. `--tz=7`).

## Format input

**JSONL** — satu objek JSON per baris (baris kosong / bukan-`{` diabaikan):

```jsonl
{"msg_id":"1","msg_type":"text","server_ts":1705300200,"from_id":"u1","from_nickname":"Budi","text":{"text":"halo"}}
{"msg_id":"2","msg_type":"text","server_ts":1705300260,"from_id":"u2","from_nickname":"Ani","text":{"text":"hai juga"},"reply_info":{"msg_id":"1","from_nickname":"Budi","text":{"text":"halo"}}}
{"msg_id":"3","msg_type":"image","server_ts":1705300320,"from_id":"u1","from_nickname":"Budi"}
```

**Array JSON** — satu file berisi `[{...}, {...}]`. Auto-deteksi dari karakter
pertama `[`.

### Field yang dipakai

| Field | Wajib | Keterangan |
|---|---|---|
| `msg_type` | ✅ | Tanpa ini, pesan dilewati. |
| `msg_id` / `mid` | — | Kunci deduplikasi. |
| `server_ts` | — | Epoch detik atau milidetik. Prioritas utama. |
| `server_time` | — | ISO `YYYY-MM-DD HH:mm:ss[±hh:mm]`. Fallback bila `server_ts` tak ada. |
| `from_id`, `from_nickname` | — | Nama pengirim; fallback `user_<id>` atau `?`. |
| `text.text` | — | Isi pesan untuk `msg_type: "text"`. |
| `reply_info` | — | Objek pesan yang dibalas (dirender sebagai kutipan). |
| `voip.duration` | — | Durasi panggilan (untuk `msg_type: "voip"`). |

## Format output

Satu pesan per baris, dikelompokkan per hari:

```
=== 15/01/2024 ===
[10:30] Budi: halo
[10:31] Ani: (balas Budi: "halo") hai juga
[10:32] Budi: [gambar]
[10:35] Ani: [panggilan 42]
```

- Header: `=== DD/MM/YYYY ===`
- Baris pesan: `[HH:mm] <pengirim>: <isi>`
- Kutipan balasan: `(balas <nama>: "<ringkasan>") ` di depan isi.
- Baris baru di dalam isi pesan diratakan jadi spasi (agar format tetap satu
  baris per pesan).

## Contoh

```bash
# tulis ke file
node chat2wa.js 178471959_1.txt -o out.txt

# WIB, kutipan dibatasi 80 karakter
node chat2wa.js log.jsonl --tz 7 --quote-limit 80

# dari stdin
cat log.jsonl | node chat2wa.js - > out.txt

# format --opt=value
node chat2wa.js log.jsonl --tz=7 --quote-limit=80 -o out.txt
```

## Perilaku & catatan

- **Timestamp**: `server_ts` diprioritaskan karena tidak ambigu. `server_time`
  hanya dipakai sebagai fallback; jika tanpa offset (`Z`/`±hh:mm`) dianggap UTC.
  Jika file Anda hanya punya `server_time` lokal (mis. WIB), gunakan `--tz 7`
  agar jam tampil benar.
- **Deduplikasi**: pesan dengan `msg_id` sama hanya muncul sekali. Jika tanpa
  `msg_id`, fallback memakai kombinasi timestamp + pengirim + tipe + isi.
- **`retract`**: pesan bertipe `retract` tidak dirender (hanya muncul sebagai
  kutipan bila dibalas).
- **Tanpa timestamp valid**: pesan dilewati dan dilaporkan ke stderr
  (`Peringatan: N pesan tanpa timestamp valid dilewati.`).
- **Header hari kosong** tidak dicetak.

## Exit code

| Kode | Arti |
|---|---|
| `0` | Sukses (termasuk `--help`). |
| `2` | Argumen salah / input tak terbaca / output tak tertulis. |

## Batasan

- File besar (ratusan MB) dimuat seluruhnya ke memori. Untuk file raksasa,
  gunakan mode JSONL dan proses per-chunk dengan `split`/`head`/`tail`.
- Isi pesan diratakan jadi satu baris; tidak ada opsi mempertahankan newline
  asli (belum diimplementasikan).
- Belum ada filter rentang tanggal (`--from` / `--to`).

## Lisensi

MIT — bebas dipakai dan dimodifikasi.