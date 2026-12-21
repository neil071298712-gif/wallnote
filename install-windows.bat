@echo off
chcp 65001 >nul
echo =====================================
echo  牆語 WallNote 一鍵安裝（Windows）
echo =====================================
where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [錯誤] 尚未安裝 Node.js，請先到 https://nodejs.org 下載 LTS 版安裝後再執行本檔。
  pause
  exit /b 1
)
node -e "const v=process.versions.node.split('.'); if(+v[0]<22||(+v[0]==22&&+v[1]<5)){console.error('需要 Node.js 22.5 以上，目前版本：'+process.version); process.exit(1)}"
if %errorlevel% neq 0 ( pause & exit /b 1 )
echo Node.js 版本檢查通過。
echo 本專案零外部相依套件，不需要 npm install。
if not exist data mkdir data
echo 安裝完成！接著執行 start-windows.bat 啟動網站。
pause
