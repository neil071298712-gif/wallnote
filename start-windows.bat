@echo off
chcp 65001 >nul
echo =====================================
echo  牆語 WallNote 啟動中…
echo  瀏覽器開啟 http://localhost:3000
echo  按 Ctrl+C 可停止伺服器
echo =====================================
start "" http://localhost:3000
node server\index.js
pause
