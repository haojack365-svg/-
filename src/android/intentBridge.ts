/**
 * 安卓原生 Intent 文件桥接：
 * 当用户在微信、QQ 或手机文件管理器中点击「用 STEP看图 打开」.step/.stp/.stl/.sldprt 等文件时，
 * MainActivity 会通过 AndroidFileBridge 暴露文件字节。
 */

export interface AndroidIncomingFile {
  fileName: string;
  buffer: ArrayBuffer;
}

interface AndroidFileBridgeApi {
  hasPendingFile?: () => boolean;
  consumePendingFileName?: () => string | null;
  consumePendingFileBase64?: () => string | null;
}

declare global {
  interface Window {
    AndroidFileBridge?: AndroidFileBridgeApi;
  }
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/** 读取当前待处理的安卓 Intent 文件（无则返回 null） */
export function consumeAndroidPendingFile(): AndroidIncomingFile | null {
  const bridge = window.AndroidFileBridge;
  if (!bridge || !bridge.hasPendingFile || !bridge.hasPendingFile()) {
    return null;
  }
  const fileName = bridge.consumePendingFileName?.() || 'model.step';
  const b64 = bridge.consumePendingFileBase64?.();
  if (!b64) {
    return null;
  }
  return {
    fileName,
    buffer: base64ToArrayBuffer(b64),
  };
}

/** 监听 App 运行过程中从后台新触发的 Intent 文件 */
export function listenAndroidOpenFile(onFile: (file: AndroidIncomingFile) => void): void {
  window.addEventListener('android-open-file', () => {
    const incoming = consumeAndroidPendingFile();
    if (incoming) {
      onFile(incoming);
    }
  });
}
