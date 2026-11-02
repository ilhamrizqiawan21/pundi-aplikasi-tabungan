import { getDb } from '../db/index.js';
import { hariIniLokal } from '../../shared/tanggal.js';
import type { Transaksi, Result } from '../../shared/types.js';
import { ERROR_MESSAGES } from '../../shared/errors.js';
import type {
  SetorInput,
  SaldoAwalInput,
  TarikInput,
  SetorMassalInput,
  HasilSetorMassal,
  BiayaAdmInput,
  BiayaAdmMassalInput,
  RencanaBiayaAdm,
  HasilBiayaAdmMassal,
  BalikInput,
  RiwayatFilter,
} from './ledger/types.js';
import { GagalBarisMassal } from './ledger/types.js';
import {
  galatTanggal,
  generateNomorBukti,
  getSaldoSiswaDb,
  getKelasAktifSiswa,
} from './ledger/helpers.js';
import { hitungRencanaBiayaAdm } from './ledger/biaya-adm-rencana.js';

export * from './ledger/types.js';

export class LedgerService {
  /**
   * Mengambil saldo terakhir siswa saat ini dari baris transaksi terakhir
   */
  public getSaldoSiswa(siswaId: number): number {
    return getSaldoSiswaDb(getDb(), siswaId);
  }

  /**
   * CAP-05: Setoran tabungan siswa
   */
  public setor(input: SetorInput): Result<Transaksi> {
    const db = getDb();
    const tanggal = input.tanggal || hariIniLokal();

    if (!Number.isSafeInteger(input.nominal) || input.nominal <= 0) {
      return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
    }
    const salahTanggal = galatTanggal(tanggal, false);
    if (salahTanggal) return { ok: false, kode: 'VALIDASI_GAGAL', pesan: salahTanggal };

    try {
      let createdTrx: Transaksi | null = null;

      const tx = db.transaction(() => {
        // Cek keberadaan siswa
        const siswa = db.prepare(`SELECT id, status FROM siswa WHERE id = ?`).get(input.siswa_id) as {
          id: number;
          status: string;
        } | undefined;

        if (!siswa) {
          throw new Error('SISWA_TIDAK_DITEMUKAN');
        }
        // Siswa lulus/keluar tidak menyetor lagi; penarikan sisa saldo tetap boleh
        if (siswa.status !== 'aktif') {
          throw new Error('SISWA_TIDAK_AKTIF');
        }

        const saldoLama = this.getSaldoSiswa(input.siswa_id);
        const saldoBaru = saldoLama + input.nominal;
        if (!Number.isSafeInteger(saldoBaru)) throw new Error('NOMINAL_TIDAK_VALID');
        const nomorBukti = generateNomorBukti(db, tanggal);
        const kelasId = getKelasAktifSiswa(db, input.siswa_id);
        const dibuatPada = new Date().toISOString();

        const insert = db.prepare(`
          INSERT INTO transaksi (
            nomor_bukti, siswa_id, kelas_id, tanggal, jenis, nilai,
            saldo_setelah, keterangan, membalik_id, impor_id, dibuat_pada
          ) VALUES (?, ?, ?, ?, 'setoran', ?, ?, ?, NULL, NULL, ?)
        `).run(
          nomorBukti,
          input.siswa_id,
          kelasId,
          tanggal,
          input.nominal,
          saldoBaru,
          input.keterangan || null,
          dibuatPada
        );

        // Audit log
        db.prepare(`
          INSERT INTO audit_log (waktu, aksi, entitas, entitas_id, ringkasan)
          VALUES (?, 'transaksi.setor', 'transaksi', ?, 'Setoran berhasil')
        `).run(dibuatPada, insert.lastInsertRowid);

        createdTrx = {
          id: Number(insert.lastInsertRowid),
          nomor_bukti: nomorBukti,
          siswa_id: input.siswa_id,
          kelas_id: kelasId,
          tanggal,
          jenis: 'setoran',
          nilai: input.nominal,
          saldo_setelah: saldoBaru,
          keterangan: input.keterangan || null,
          membalik_id: null,
          impor_id: null,
          dibuat_pada: dibuatPada,
        };
      });

      tx();

      return { ok: true, data: createdTrx! };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'SISWA_TIDAK_DITEMUKAN') {
        return { ok: false, kode: 'SISWA_TIDAK_DITEMUKAN', pesan: ERROR_MESSAGES.SISWA_TIDAK_DITEMUKAN };
      }
      if (msg === 'SISWA_TIDAK_AKTIF') {
        return { ok: false, kode: 'SISWA_TIDAK_AKTIF', pesan: ERROR_MESSAGES.SISWA_TIDAK_AKTIF };
      }
      if (msg === 'NOMINAL_TIDAK_VALID') {
        return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
      }
      console.error('ledger.setor gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-19: Setoran massal satu kelas. Semua baris disimpan dalam satu transaksi SQL lewat `setor`
   * (nomor bukti dan saldo dibuat di sana); satu baris gagal berarti tidak ada yang tersimpan.
   */
  public setorMassal(input: SetorMassalInput): Result<HasilSetorMassal> {
    const db = getDb();
    try {
      const transaksiIds: number[] = [];
      let total = 0;
      db.transaction(() => {
        input.baris.forEach((b, i) => {
          const res = this.setor({
            siswa_id: b.siswa_id,
            nominal: b.nominal,
            tanggal: input.tanggal,
            keterangan: input.keterangan,
          });
          if (!res.ok) throw new GagalBarisMassal(res, i + 1);
          transaksiIds.push(res.data.id);
          total += b.nominal;
        });
      })();
      if (!Number.isSafeInteger(total)) {
        // Tidak terjangkau karena tiap saldo sudah dicek; dijaga agar jumlah tidak pernah tidak valid
        return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
      }
      return { ok: true, data: { jumlah: transaksiIds.length, total, transaksi_ids: transaksiIds } };
    } catch (err: unknown) {
      if (err instanceof GagalBarisMassal) {
        return {
          ok: false,
          kode: err.hasil.kode,
          pesan: `Baris ke-${err.nomorBaris}: ${err.hasil.pesan} Tidak ada setoran yang tersimpan.`,
        };
      }
      console.error('ledger.setorMassal gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-08: Biaya administrasi satu siswa. Transaksi tersendiri (`biaya_adm`) yang mengurangi saldo;
   * tidak boleh membuat saldo negatif. Uang tidak keluar dari laci, jadi tidak masuk hitungan kas.
   */
  public biayaAdm(input: BiayaAdmInput): Result<Transaksi> {
    const db = getDb();
    const tanggal = input.tanggal || hariIniLokal();

    if (!Number.isSafeInteger(input.nominal) || input.nominal <= 0) {
      return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
    }
    const salahTanggal = galatTanggal(tanggal, false);
    if (salahTanggal) return { ok: false, kode: 'VALIDASI_GAGAL', pesan: salahTanggal };

    try {
      let createdTrx: Transaksi | null = null;
      db.transaction(() => {
        const siswa = db.prepare(`SELECT id FROM siswa WHERE id = ?`).get(input.siswa_id);
        if (!siswa) throw new Error('SISWA_TIDAK_DITEMUKAN');

        const saldoLama = this.getSaldoSiswa(input.siswa_id);
        if (input.nominal > saldoLama) throw new Error('SALDO_TIDAK_CUKUP');

        const saldoBaru = saldoLama - input.nominal;
        const nomorBukti = generateNomorBukti(db, tanggal);
        const kelasId = getKelasAktifSiswa(db, input.siswa_id);
        const dibuatPada = new Date().toISOString();

        const insert = db.prepare(`
          INSERT INTO transaksi (
            nomor_bukti, siswa_id, kelas_id, tanggal, jenis, nilai,
            saldo_setelah, keterangan, membalik_id, impor_id, dibuat_pada
          ) VALUES (?, ?, ?, ?, 'biaya_adm', ?, ?, ?, NULL, NULL, ?)
        `).run(nomorBukti, input.siswa_id, kelasId, tanggal, -input.nominal, saldoBaru, input.keterangan || null, dibuatPada);

        db.prepare(`
          INSERT INTO audit_log (waktu, aksi, entitas, entitas_id, ringkasan)
          VALUES (?, 'transaksi.biaya_adm', 'transaksi', ?, 'Biaya administrasi dicatat')
        `).run(dibuatPada, insert.lastInsertRowid);

        createdTrx = {
          id: Number(insert.lastInsertRowid),
          nomor_bukti: nomorBukti,
          siswa_id: input.siswa_id,
          kelas_id: kelasId,
          tanggal,
          jenis: 'biaya_adm',
          nilai: -input.nominal,
          saldo_setelah: saldoBaru,
          keterangan: input.keterangan || null,
          membalik_id: null,
          impor_id: null,
          dibuat_pada: dibuatPada,
        };
      })();
      return { ok: true, data: createdTrx! };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'SISWA_TIDAK_DITEMUKAN') {
        return { ok: false, kode: 'SISWA_TIDAK_DITEMUKAN', pesan: ERROR_MESSAGES.SISWA_TIDAK_DITEMUKAN };
      }
      if (msg === 'SALDO_TIDAK_CUKUP') {
        return { ok: false, kode: 'SALDO_TIDAK_CUKUP', pesan: ERROR_MESSAGES.SALDO_TIDAK_CUKUP };
      }
      console.error('ledger.biayaAdm gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * Rencana potongan biaya administrasi satu kelas (hanya membaca). Aturan (D-06): hanya siswa aktif;
   * siswa yang saldonya kurang dari biaya dilewati (tidak ada potongan sebagian); siswa yang sudah dipotong
   * untuk periode yang sama (dan belum dikoreksi) dilewati agar tidak ganda.
   */
  public rencanaBiayaAdm(input: { kelas_id: number; nominal: number; periode: string }): Result<RencanaBiayaAdm> {
    return hitungRencanaBiayaAdm(getDb(), input, (id) => this.getSaldoSiswa(id));
  }

  /**
   * CAP-08: Potong biaya administrasi satu kelas sekaligus. Rencana dihitung ulang di dalam transaksi SQL
   * (bukan memercayai pratinjau), lalu tiap siswa yang layak dipotong lewat `biayaAdm`; gagal satu = batal semua.
   */
  public biayaAdmMassal(input: BiayaAdmMassalInput): Result<HasilBiayaAdmMassal> {
    const db = getDb();
    try {
      let hasil: HasilBiayaAdmMassal | null = null;
      let galat: { kode: string; pesan: string } | null = null;
      db.transaction(() => {
        const rencana = this.rencanaBiayaAdm(input);
        if (!rencana.ok) {
          galat = rencana;
          return;
        }
        if (rencana.data.dipotong.length === 0) {
          galat = { kode: 'VALIDASI_GAGAL', pesan: 'Tidak ada siswa yang bisa dipotong pada kelas ini.' };
          return;
        }
        for (const s of rencana.data.dipotong) {
          const res = this.biayaAdm({
            siswa_id: s.siswa_id,
            nominal: input.nominal,
            tanggal: input.tanggal,
            keterangan: rencana.data.keterangan,
          });
          if (!res.ok) throw new GagalBarisMassal(res, rencana.data.dipotong.indexOf(s) + 1);
        }
        hasil = {
          jumlah: rencana.data.dipotong.length,
          total: rencana.data.dipotong.length * input.nominal,
          dilewati: rencana.data.dilewati,
        };
      })();
      if (galat) return { ok: false, ...(galat as { kode: string; pesan: string }) };
      return { ok: true, data: hasil! };
    } catch (err: unknown) {
      if (err instanceof GagalBarisMassal) {
        return { ok: false, kode: err.hasil.kode, pesan: `Siswa ke-${err.nomorBaris}: ${err.hasil.pesan} Tidak ada potongan yang tersimpan.` };
      }
      console.error('ledger.biayaAdmMassal gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-14: Saldo awal siswa hasil migrasi dari aplikasi lama.
   * Dicatat sebagai transaksi `saldo_awal` (bukan setoran) dan hanya untuk siswa yang belum punya transaksi.
   * Aman dipanggil di dalam transaksi SQL pemanggil (menjadi savepoint), sehingga impor tetap atomik.
   */
  public saldoAwal(input: SaldoAwalInput): Result<Transaksi> {
    const db = getDb();

    if (!Number.isSafeInteger(input.nominal) || input.nominal <= 0) {
      return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
    }
    // Saldo awal boleh bertanggal lampau; yang dicek hanya keberadaannya di kalender
    const salahTanggal = galatTanggal(input.tanggal, true);
    if (salahTanggal) return { ok: false, kode: 'VALIDASI_GAGAL', pesan: salahTanggal };

    try {
      let dibuat: Transaksi | null = null;

      const tx = db.transaction(() => {
        const siswa = db.prepare(`SELECT id FROM siswa WHERE id = ?`).get(input.siswa_id);
        if (!siswa) throw new Error('SISWA_TIDAK_DITEMUKAN');

        const sudahAda = db.prepare(`SELECT COUNT(*) AS n FROM transaksi WHERE siswa_id = ?`).get(input.siswa_id) as {
          n: number;
        };
        if (sudahAda.n > 0) throw new Error('SALDO_AWAL_DITOLAK');

        const nomorBukti = generateNomorBukti(db, input.tanggal);
        const kelasId = getKelasAktifSiswa(db, input.siswa_id);
        const dibuatPada = new Date().toISOString();
        const keterangan = input.keterangan || 'Saldo awal';

        const insert = db
          .prepare(
            `INSERT INTO transaksi (
               nomor_bukti, siswa_id, kelas_id, tanggal, jenis, nilai,
               saldo_setelah, keterangan, membalik_id, impor_id, dibuat_pada
             ) VALUES (?, ?, ?, ?, 'saldo_awal', ?, ?, ?, NULL, ?, ?)`
          )
          .run(
            nomorBukti,
            input.siswa_id,
            kelasId,
            input.tanggal,
            input.nominal,
            input.nominal,
            keterangan,
            input.impor_id ?? null,
            dibuatPada
          );

        db.prepare(
          `INSERT INTO audit_log (waktu, aksi, entitas, entitas_id, ringkasan)
           VALUES (?, 'transaksi.saldo_awal', 'transaksi', ?, 'Saldo awal dicatat')`
        ).run(dibuatPada, insert.lastInsertRowid);

        dibuat = {
          id: Number(insert.lastInsertRowid),
          nomor_bukti: nomorBukti,
          siswa_id: input.siswa_id,
          kelas_id: kelasId,
          tanggal: input.tanggal,
          jenis: 'saldo_awal',
          nilai: input.nominal,
          saldo_setelah: input.nominal,
          keterangan,
          membalik_id: null,
          impor_id: input.impor_id ?? null,
          dibuat_pada: dibuatPada,
        };
      });
      tx();

      return { ok: true, data: dibuat! };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'SISWA_TIDAK_DITEMUKAN') {
        return { ok: false, kode: 'SISWA_TIDAK_DITEMUKAN', pesan: ERROR_MESSAGES.SISWA_TIDAK_DITEMUKAN };
      }
      if (msg === 'SALDO_AWAL_DITOLAK') {
        return {
          ok: false,
          kode: 'VALIDASI_GAGAL',
          pesan: 'Saldo awal hanya bisa dicatat untuk siswa yang belum punya transaksi.',
        };
      }
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-06: Penarikan tabungan siswa
   */
  public tarik(input: TarikInput): Result<Transaksi> {
    const db = getDb();
    const tanggal = input.tanggal || hariIniLokal();

    if (!Number.isSafeInteger(input.nominal) || input.nominal <= 0) {
      return { ok: false, kode: 'NOMINAL_TIDAK_VALID', pesan: ERROR_MESSAGES.NOMINAL_TIDAK_VALID };
    }
    const salahTanggal = galatTanggal(tanggal, false);
    if (salahTanggal) return { ok: false, kode: 'VALIDASI_GAGAL', pesan: salahTanggal };

    try {
      let createdTrx: Transaksi | null = null;

      const tx = db.transaction(() => {
        const siswa = db.prepare(`SELECT id, status FROM siswa WHERE id = ?`).get(input.siswa_id) as {
          id: number;
          status: string;
        } | undefined;

        if (!siswa) {
          throw new Error('SISWA_TIDAK_DITEMUKAN');
        }

        const saldoLama = this.getSaldoSiswa(input.siswa_id);
        if (input.nominal > saldoLama) {
          throw new Error('SALDO_TIDAK_CUKUP');
        }

        const saldoBaru = saldoLama - input.nominal;
        const nomorBukti = generateNomorBukti(db, tanggal);
        const kelasId = getKelasAktifSiswa(db, input.siswa_id);
        const dibuatPada = new Date().toISOString();

        const insert = db.prepare(`
          INSERT INTO transaksi (
            nomor_bukti, siswa_id, kelas_id, tanggal, jenis, nilai,
            saldo_setelah, keterangan, membalik_id, impor_id, dibuat_pada
          ) VALUES (?, ?, ?, ?, 'penarikan', ?, ?, ?, NULL, NULL, ?)
        `).run(
          nomorBukti,
          input.siswa_id,
          kelasId,
          tanggal,
          -input.nominal,
          saldoBaru,
          input.keterangan || null,
          dibuatPada
        );

        db.prepare(`
          INSERT INTO audit_log (waktu, aksi, entitas, entitas_id, ringkasan)
          VALUES (?, 'transaksi.tarik', 'transaksi', ?, 'Penarikan berhasil')
        `).run(dibuatPada, insert.lastInsertRowid);

        createdTrx = {
          id: Number(insert.lastInsertRowid),
          nomor_bukti: nomorBukti,
          siswa_id: input.siswa_id,
          kelas_id: kelasId,
          tanggal,
          jenis: 'penarikan',
          nilai: -input.nominal,
          saldo_setelah: saldoBaru,
          keterangan: input.keterangan || null,
          membalik_id: null,
          impor_id: null,
          dibuat_pada: dibuatPada,
        };
      });

      tx();

      return { ok: true, data: createdTrx! };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'SISWA_TIDAK_DITEMUKAN') {
        return { ok: false, kode: 'SISWA_TIDAK_DITEMUKAN', pesan: ERROR_MESSAGES.SISWA_TIDAK_DITEMUKAN };
      }
      if (msg === 'SALDO_TIDAK_CUKUP') {
        return { ok: false, kode: 'SALDO_TIDAK_CUKUP', pesan: ERROR_MESSAGES.SALDO_TIDAK_CUKUP };
      }
      console.error('ledger.tarik gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-07: Koreksi transaksi (membuat transaksi pembalik)
   */
  public balik(input: BalikInput): Result<Transaksi> {
    const db = getDb();
    const alasan = input.alasan?.trim();
    if (!alasan || alasan.length < 3) {
      return { ok: false, kode: 'ALASAN_KOREKSI_WAJIB', pesan: ERROR_MESSAGES.ALASAN_KOREKSI_WAJIB };
    }
    // Sama dengan batas di IPC (TransaksiBalikSchema); service tidak boleh bergantung pada lapisan IPC saja
    if (alasan.length > 255) {
      return { ok: false, kode: 'VALIDASI_GAGAL', pesan: 'Alasan koreksi maksimal 255 karakter.' };
    }

    try {
      let createdTrx: Transaksi | null = null;

      const tx = db.transaction(() => {
        const target = db.prepare(`SELECT * FROM transaksi WHERE id = ?`).get(input.transaksi_id) as Transaksi | undefined;
        if (!target) {
          throw new Error('TRANSAKSI_TIDAK_DITEMUKAN');
        }

        if (target.jenis === 'pembalik') {
          throw new Error('TRANSAKSI_PEMBALIK_DITOLAK');
        }

        // Cek apakah transaksi ini sudah pernah dibalik
        const sudahDibalik = db.prepare(`SELECT id FROM transaksi WHERE membalik_id = ?`).get(target.id);
        if (sudahDibalik) {
          throw new Error('TRANSAKSI_SUDAH_DIBALIK');
        }

        const saldoLama = this.getSaldoSiswa(target.siswa_id);
        const nilaiPembalik = -target.nilai;
        const saldoBaru = saldoLama + nilaiPembalik;

        if (saldoBaru < 0) {
          throw new Error('SALDO_TIDAK_CUKUP');
        }

        const tanggal = hariIniLokal();
        const nomorBukti = generateNomorBukti(db, tanggal);
        const dibuatPada = new Date().toISOString();

        const insert = db.prepare(`
          INSERT INTO transaksi (
            nomor_bukti, siswa_id, kelas_id, tanggal, jenis, nilai,
            saldo_setelah, keterangan, membalik_id, impor_id, dibuat_pada
          ) VALUES (?, ?, ?, ?, 'pembalik', ?, ?, ?, ?, NULL, ?)
        `).run(
          nomorBukti,
          target.siswa_id,
          target.kelas_id,
          tanggal,
          nilaiPembalik,
          saldoBaru,
          `Koreksi atas ${target.nomor_bukti}: ${alasan}`,
          target.id,
          dibuatPada
        );

        db.prepare(`
          INSERT INTO audit_log (waktu, aksi, entitas, entitas_id, ringkasan)
          VALUES (?, 'transaksi.balik', 'transaksi', ?, 'Pembalikan transaksi berhasil')
        `).run(dibuatPada, insert.lastInsertRowid);

        createdTrx = {
          id: Number(insert.lastInsertRowid),
          nomor_bukti: nomorBukti,
          siswa_id: target.siswa_id,
          kelas_id: target.kelas_id,
          tanggal,
          jenis: 'pembalik',
          nilai: nilaiPembalik,
          saldo_setelah: saldoBaru,
          keterangan: `Koreksi atas ${target.nomor_bukti}: ${alasan}`,
          membalik_id: target.id,
          impor_id: null,
          dibuat_pada: dibuatPada,
        };
      });

      tx();

      return { ok: true, data: createdTrx! };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'TRANSAKSI_TIDAK_DITEMUKAN') {
        return { ok: false, kode: 'TRANSAKSI_TIDAK_DITEMUKAN', pesan: ERROR_MESSAGES.TRANSAKSI_TIDAK_DITEMUKAN };
      }
      if (msg === 'TRANSAKSI_PEMBALIK_DITOLAK') {
        return { ok: false, kode: 'TRANSAKSI_PEMBALIK_DITOLAK', pesan: ERROR_MESSAGES.TRANSAKSI_PEMBALIK_DITOLAK };
      }
      if (msg === 'TRANSAKSI_SUDAH_DIBALIK') {
        return { ok: false, kode: 'TRANSAKSI_SUDAH_DIBALIK', pesan: ERROR_MESSAGES.TRANSAKSI_SUDAH_DIBALIK };
      }
      if (msg === 'SALDO_TIDAK_CUKUP') {
        return { ok: false, kode: 'SALDO_TIDAK_CUKUP', pesan: 'Pembalikan ditolak karena menyebabkan saldo siswa menjadi negatif.' };
      }
      // Hanya kode galat, tanpa pesan/nominal/nama (NFR-02)
      console.error('ledger.balik gagal:', (err as { code?: string }).code ?? 'TAK_DIKENAL');
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }

  /**
   * CAP-10: Riwayat transaksi (buku besar).
   * `saldo_setelah` pada tabel adalah snapshot saat transaksi ditambahkan. Untuk tampilan
   * riwayat, saldo dihitung ulang berdasarkan tanggal kejadian lalu ID agar transaksi lampau
   * yang baru dicatat tidak merusak saldo berjalan kronologis.
   */
  public riwayat(filter: RiwayatFilter): Result<Transaksi[]> {
    const db = getDb();
    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filter.siswa_id) {
      conditions.push('t.siswa_id = ?');
      params.push(filter.siswa_id);
    }
    if (filter.tanggal) {
      conditions.push('t.tanggal = ?');
      params.push(filter.tanggal);
    }
    if (filter.dari_tanggal) {
      conditions.push('t.tanggal >= ?');
      params.push(filter.dari_tanggal);
    }
    if (filter.sampai_tanggal) {
      conditions.push('t.tanggal <= ?');
      params.push(filter.sampai_tanggal);
    }
    if (filter.kelas_id) {
      conditions.push('t.kelas_id = ?');
      params.push(filter.kelas_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = filter.semua ? -1 : filter.limit ? Math.min(filter.limit, 500) : 100; // SQLite: LIMIT -1 = tanpa batas

    try {
      const rows = db.prepare(`
        WITH transaksi_berjalan AS (
          SELECT
            t.id,
            t.nomor_bukti,
            t.siswa_id,
            t.kelas_id,
            t.tanggal,
            t.jenis,
            t.nilai,
            SUM(t.nilai) OVER (
              PARTITION BY t.siswa_id
              ORDER BY t.tanggal ASC, t.id ASC
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
            ) AS saldo_berjalan,
            t.keterangan,
            t.membalik_id,
            t.impor_id,
            t.dibuat_pada,
            s.nama AS siswa_nama,
            s.nomor AS siswa_nomor,
            k.nama AS kelas_nama
          FROM transaksi t
          JOIN siswa s ON s.id = t.siswa_id
          LEFT JOIN kelas k ON k.id = t.kelas_id
        )
        SELECT
          t.id,
          t.nomor_bukti,
          t.siswa_id,
          t.kelas_id,
          t.tanggal,
          t.jenis,
          t.nilai,
          t.saldo_berjalan AS saldo_setelah,
          t.keterangan,
          t.membalik_id,
          t.impor_id,
          t.dibuat_pada,
          t.siswa_nama,
          t.siswa_nomor,
          t.kelas_nama
        FROM transaksi_berjalan t
        ${whereClause}
        ORDER BY t.tanggal DESC, t.id DESC
        LIMIT ?
      `).all(...params, limit) as Transaksi[];

      return { ok: true, data: rows };
    } catch {
      return { ok: false, kode: 'DATABASE_ERROR', pesan: ERROR_MESSAGES.DATABASE_ERROR };
    }
  }
}
