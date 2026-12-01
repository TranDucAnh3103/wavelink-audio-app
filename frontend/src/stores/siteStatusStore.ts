import { create } from 'zustand';

interface SiteStatusState {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  allowUserImport: boolean;
  allowGuestChat: boolean;
  apkArm64Url: string;
  apkAllCpuUrl: string;
  setMaintenance: (active: boolean, message?: string) => void;
  setSiteStatus: (status: {
    maintenanceMode?: boolean;
    maintenanceMessage?: string;
    allowUserImport?: boolean;
    allowGuestChat?: boolean;
    apkArm64Url?: string;
    apkAllCpuUrl?: string;
  }) => void;
}

export const useSiteStatusStore = create<SiteStatusState>((set) => ({
  maintenanceMode: false,
  maintenanceMessage: '',
  allowUserImport: true,
  allowGuestChat: true,
  apkArm64Url: '',
  apkAllCpuUrl: '',
  setMaintenance: (active, message) =>
    set((state) => ({
      maintenanceMode: active,
      maintenanceMessage: active
        ? message || state.maintenanceMessage || 'Hệ thống đang bảo trì. Vui lòng quay lại sau.'
        : '',
    })),
  setSiteStatus: (status) =>
    set((state) => ({
      maintenanceMode: status.maintenanceMode ?? state.maintenanceMode,
      maintenanceMessage: status.maintenanceMessage ?? state.maintenanceMessage,
      allowUserImport: status.allowUserImport ?? state.allowUserImport,
      allowGuestChat: status.allowGuestChat ?? state.allowGuestChat,
      apkArm64Url: status.apkArm64Url !== undefined ? status.apkArm64Url : state.apkArm64Url,
      apkAllCpuUrl: status.apkAllCpuUrl !== undefined ? status.apkAllCpuUrl : state.apkAllCpuUrl,
    })),
}));
