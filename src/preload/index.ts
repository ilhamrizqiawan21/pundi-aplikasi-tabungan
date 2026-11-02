import { contextBridge, ipcRenderer } from 'electron';
import type { PundiApi } from '../shared/types.js';

const api: PundiApi = {
  // Siswa
  siswaCari: (query, kelasId, status, batas) =>
    ipcRenderer.invoke('siswa.cari', { query, kelasId, status, batas }),
  siswaDetail: (id) => ipcRenderer.invoke('siswa.detail', { id }),
  siswaSimpan: (data) => ipcRenderer.invoke('siswa.simpan', data),
  siswaHapus: (id) => ipcRenderer.invoke('siswa.hapus', { id }),

  // Impor
  imporContoh: () => ipcRenderer.invoke('impor.contoh'),
  imporPratinjau: (tokenBerkas, opsi) =>
    ipcRenderer.invoke('impor.pratinjau', { tokenBerkas, ...opsi }),
  imporTerapkan: (tokenBerkas, opsi) =>
    ipcRenderer.invoke('impor.terapkan', { tokenBerkas, ...opsi }),

  // Akademik
  tahunAjaranDaftar: () => ipcRenderer.invoke('akademik.tahunAjaranDaftar'),
  tahunAjaranSimpan: (data) =>
    ipcRenderer.invoke('akademik.tahunAjaranSimpan', data),
  tahunAjaranHapus: (id) => ipcRenderer.invoke('akademik.tahunAjaranHapus', { id }),
  kelasDaftar: (tahunAjaranId) =>
    ipcRenderer.invoke('akademik.kelasDaftar', { tahunAjaranId }),
  kelasSimpan: (data) => ipcRenderer.invoke('akademik.kelasSimpan', data),
  kelasHapus: (id) => ipcRenderer.invoke('akademik.kelasHapus', { id }),
  kelasSalin: (dariId, keId) => ipcRenderer.invoke('akademik.kelasSalin', { dari_id: dariId, ke_id: keId }),

  // Kenaikan Kelas
  kenaikanDaftar: (kelasAsalId, tahunTujuanId) =>
    ipcRenderer.invoke('kenaikan.daftar', { kelas_asal_id: kelasAsalId, tahun_ajaran_tujuan_id: tahunTujuanId }),
  kenaikanTerapkan: (data) => ipcRenderer.invoke('kenaikan.terapkan', data),

  // Transaksi & Buku Besar
  transaksiSetor: (data) => ipcRenderer.invoke('transaksi.setor', data),
  transaksiSetorMassal: (data) => ipcRenderer.invoke('transaksi.setorMassal', data),
  biayaAdmRencana: (data) => ipcRenderer.invoke('biayaAdm.rencana', data),
  biayaAdmTerapkan: (data) => ipcRenderer.invoke('biayaAdm.terapkan', data),
  kunciStatus: () => ipcRenderer.invoke('kunci.status'),
  kunciBuka: (pin) => ipcRenderer.invoke('kunci.buka', { pin }),
  kunciKunciSekarang: () => ipcRenderer.invoke('kunci.kunciSekarang'),
  kunciAtur: (pin) => ipcRenderer.invoke('kunci.atur', { pin }),
  kunciUbah: (pinLama, pinBaru) => ipcRenderer.invoke('kunci.ubah', { pinLama, pinBaru }),
  kunciMatikan: (pin) => ipcRenderer.invoke('kunci.matikan', { pin }),
  kunciPulihkan: (kode, pinBaru) => ipcRenderer.invoke('kunci.pulihkan', { kode, pinBaru }),
  transaksiTarik: (data) => ipcRenderer.invoke('transaksi.tarik', data),
  transaksiBalik: (data) => ipcRenderer.invoke('transaksi.balik', data),
  transaksiRiwayat: (filter) =>
    ipcRenderer.invoke('transaksi.riwayat', filter),

  // Laporan & Dasbor
  laporanKasHarian: (tanggal) =>
    ipcRenderer.invoke('laporan.kasHarian', { tanggal }),
  laporanRekapKelas: (tahunAjaranId) =>
    ipcRenderer.invoke('laporan.rekapKelas', { tahunAjaranId }),
  laporanRekapSiswa: (filter) =>
    ipcRenderer.invoke('laporan.rekapSiswa', filter),

  laporanRekapBulanan: (dari, sampai) => ipcRenderer.invoke('laporan.rekapBulanan', { dari, sampai }),
  laporanSiswaPasif: (bulan) => ipcRenderer.invoke('laporan.siswaPasif', { bulan }),
  auditDaftar: (sebelumId) => ipcRenderer.invoke('audit.daftar', { sebelumId }),
  laporanTransaksi: (filter) => ipcRenderer.invoke('laporan.transaksi', filter),
  laporanEkspor: (data) => ipcRenderer.invoke('laporan.ekspor', data),

  // Pengaturan & Profil
  profilSekolahBaca: () => ipcRenderer.invoke('pengaturan.profilBaca'),
  profilSekolahSimpan: (data) =>
    ipcRenderer.invoke('pengaturan.profilSimpan', data),
  profilLogoPilih: () => ipcRenderer.invoke('pengaturan.logoPilih'),
  profilLogoHapus: () => ipcRenderer.invoke('pengaturan.logoHapus'),
  pengaturanBaca: () => ipcRenderer.invoke('pengaturan.baca'),
  pengaturanSimpan: (data) =>
    ipcRenderer.invoke('pengaturan.simpan', data),

  // Integritas & Backup
  integritasPeriksa: () => ipcRenderer.invoke('integritas.periksa'),
  backupBuat: (keterangan) =>
    ipcRenderer.invoke('backup.buat', { keterangan }),
  backupSalinKeLuar: () => ipcRenderer.invoke('backup.salinKeLuar'),
  backupTerakhirKeLuar: () => ipcRenderer.invoke('backup.terakhirKeLuar'),
  backupTerakhir: () => ipcRenderer.invoke('backup.terakhir'),
  backupDaftar: () => ipcRenderer.invoke('backup.daftar'),
  backupRestore: (tokenBerkas) =>
    ipcRenderer.invoke('backup.restore', { tokenBerkas }),

  // Dialog
  dialogPilihFile: (opsi) => ipcRenderer.invoke('dialog.pilihFile', opsi),

  // Cetak & PDF
  cetakStruk: (transaksiId) => ipcRenderer.invoke('cetak.struk', { id: transaksiId }),
  cetakStrukHtml: (transaksiId) => ipcRenderer.invoke('cetak.strukHtml', { id: transaksiId }),
  cetakLaporanHtml: (input) => ipcRenderer.invoke('cetak.laporanHtml', input),
  cetakLaporanPdf: (input) => ipcRenderer.invoke('cetak.laporanPdf', input),
  cetakHtml: (html) => ipcRenderer.invoke('cetak.html', { html }),
};

contextBridge.exposeInMainWorld('pundi', api);

