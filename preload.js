const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("gf2API", {
  loadRecords: () => ipcRenderer.invoke("load-records"),
  loadAccountSnapshot: () => ipcRenderer.invoke("load-account-snapshot"),
  listAccounts: () => ipcRenderer.invoke("list-accounts"),
  createAccount: (account) => ipcRenderer.invoke("create-account", account),
  updateActiveAccount: (account) => ipcRenderer.invoke("update-active-account", account),
  updateAccount: (accountId, account) => ipcRenderer.invoke("update-account", accountId, account),
  deleteAccount: (accountId) => ipcRenderer.invoke("delete-account", accountId),
  switchAccount: (accountId) => ipcRenderer.invoke("switch-account", accountId),
  loadSignatureMap: () => ipcRenderer.invoke("load-signature-map"),
  loadItemMap: () => ipcRenderer.invoke("load-item-map"),
  loadCharacterArtMap: () => ipcRenderer.invoke("load-character-art-map"),
  loadWeaponArtMap: () => ipcRenderer.invoke("load-weapon-art-map"),
  loadOutfitPoolMap: () => ipcRenderer.invoke("load-outfit-pool-map"),
  loadPoolMap: () => ipcRenderer.invoke("load-pool-map"),
  loadPoolCatalog: () => ipcRenderer.invoke("load-pool-catalog"),
  refreshPoolCatalog: () => ipcRenderer.invoke("refresh-pool-catalog"),
  saveRecords: (records, expected, entries) => ipcRenderer.invoke("save-records", records, expected, entries),
  loadExternalAcquisitions: () => ipcRenderer.invoke("load-external-acquisitions"),
  saveExternalAcquisitions: (entries, expected) => ipcRenderer.invoke("save-external-acquisitions", entries, expected),
  exportRecords: () => ipcRenderer.invoke("export-records"),
  loadRecruitmentReportArt: (doll) => ipcRenderer.invoke("load-recruitment-report-art", doll),
  saveRecruitmentReport: (name, bytes) => ipcRenderer.invoke("save-recruitment-report", name, bytes),
  importRecords: () => ipcRenderer.invoke("import-records"),
  backupRecordsBeforeImport: () => ipcRenderer.invoke("backup-records-before-import"),
  syncAccount: (params) => ipcRenderer.invoke("sync-account", params),
  cancelSync: () => ipcRenderer.invoke("cancel-sync"),
  onSyncProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("sync-progress", listener);
    return () => ipcRenderer.removeListener("sync-progress", listener);
  },
  loadConfig: () => ipcRenderer.invoke("load-config"),
  saveConfig: (config, expected) => ipcRenderer.invoke("save-config", config, expected),
  openDataFolder: () => ipcRenderer.invoke("open-data-folder"),
  updateItemMap: () => ipcRenderer.invoke("update-item-map"),
  checkAppUpdate: () => ipcRenderer.invoke("check-app-update"),
  checkLaunchUpdates: () => ipcRenderer.invoke("check-launch-updates"),
  openExternalUrl: (url) => ipcRenderer.invoke("open-external-url", url),
  exportManualTemplate: () => ipcRenderer.invoke("export-manual-template"),
  importManualRecords: () => ipcRenderer.invoke("import-manual-records")
});
