@echo off
chcp 65001 >nul
title Nivalis 一键编译
cd /d "%~dp0"
set "ROOT=%CD%"

echo ============================================================
echo   Nivalis 一键编译
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo   [x] 没找到 Node.js，先装 Node 再来
  pause
  exit /b 1
)

where pnpm >nul 2>&1
if errorlevel 1 (
  echo   [x] 没找到 pnpm，先跑：npm i -g pnpm
  pause
  exit /b 1
)

if not exist "_tools\mingw64\bin\gcc.exe" (
  echo   [x] 工具链缺失：_tools\mingw64\bin\gcc.exe
  pause
  exit /b 1
)

set "PATH=%ROOT%\_tools\mingw64\bin;%PATH%"
set "CC=%ROOT%\_tools\mingw64\bin\gcc.exe"
set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
set "ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/"
set "CSC_IDENTITY_AUTO_DISCOVERY=false"

if not exist "node_modules" (
  echo [1/4] 装依赖，第一次比较久，之后会跳过...
  call pnpm install --registry=https://registry.npmmirror.com
  if errorlevel 1 goto FAILED
) else (
  echo [1/4] 依赖已就绪，跳过
)

echo [2/4] 构建工作区包...
call pnpm build:js
if errorlevel 1 goto FAILED

echo [3/4] 编译主程序...
call pnpm run build:host-release
if errorlevel 1 goto FAILED
call pnpm run bundle:runtime
if errorlevel 1 goto FAILED
pushd apps\desktop
call npx electron-vite build
if errorlevel 1 (
  popd
  goto FAILED
)

echo [4/4] 打包安装程序...
call pnpm exec electron-builder --win nsis --publish never -c.directories.output="%ROOT%\dist-output"
if errorlevel 1 (
  popd
  goto FAILED
)
popd

echo.
echo ============================================================
echo   编译完成，安装包在 dist-output 目录：
echo ============================================================
dir /b dist-output\*.exe 2>nul
echo.
pause
exit /b 0

:FAILED
echo.
echo   [x] 编译失败，看上面最后几行报错
pause
exit /b 1
