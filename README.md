# STEP看图 (`sw-mobile-viewer`)

面向安卓手机的 **STEP 三维看图与几何尺寸测量应用**（完全离线本地运行，基于 Open CASCADE WASM + Three.js + Capacitor 8）。
A mobile offline **STEP CAD viewer & geometry dimension inspector** for Android (Open CASCADE WASM + Three.js + Capacitor 8).

---

## 核心功能 / Key Features

1. **打开即看整体尺寸**：加载 SolidWorks 导出的 `.STEP` / `.STP` 后自动标出总长宽高（`X / Y / Z mm`）。
2. **点面测尺寸（B-rep 智能识别）**：
   - 点选圆孔/圆柱面 → 自动识别**直径 `Ø`、半径 `R`、柱高/孔深**；
   - 点选平面 → 识别**长宽尺寸与面积**；
   - 连续点选 2 个面 → 自动计算**平行面壁厚/间距、两孔中心距、两面夹角、孔心到平面距离**。
3. **自由点对点测距 + 三维剖切**：支持在任意表面点击两点测直线距离（`D / ΔX / ΔY / ΔZ mm`）与 X/Y/Z 实时剖面查看内部结构。
4. **多格式兼容**：主力支持 `.STEP / .STP`，同时兼容 `.IGES / .STL / .SLDPRT / .SLDASM / .DXF`。

---

## 推送到 GitHub 自动打包 APK / Cloud APK Build via GitHub Actions

1. 将本仓库推送到您的 GitHub 仓库：
   ```bash
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git push -u origin main
   ```
2. 在 GitHub 仓库打开 **Actions** → **Build Android APK**（自动触发或手动点击 **Run workflow**）。
3. 构建完成后下载 Artifact **`SWMobileViewer-debug-apk`** 中的 `app-debug.apk` 安装到安卓手机即可。

### 局域网手机浏览器立即体验 / Instant LAN Preview
```bash
npm run build
npm run serve:phone
```
