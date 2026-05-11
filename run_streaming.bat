@echo off
REM Run Kit application with streaming enabled for local web development
REM
REM Usage:
REM   run_streaming.bat
REM   run_streaming.bat --/app/auto_load_usd=/path/to/scene.usd
REM
REM Environment variables:
REM   USD_URL - Path to USD file to load (optional, has default)

setlocal enabledelayedexpansion

REM Get the directory where this script is located
set "SCRIPT_DIR=%~dp0"
REM Remove trailing backslash
set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

cd /d "%SCRIPT_DIR%"

REM Build if not already built
if not exist "_build" (
    echo Building Kit application first...

    REM 1. Initialize the kit-cae submodule
    echo Initializing kit-cae submodule...
    git submodule update --init --recursive
    if errorlevel 1 ( echo Submodule init failed! & exit /b 1 )

    REM 2. Build kit-cae schemas
    REM Pass --vs2022 because deps\kit-cae\tools\repoman\schema.py forces --vs2019
    REM by default, and VS 2019 is not installed on this machine.
    REM Also wipe any stale _build/_install from a previously failed configure,
    REM otherwise CMake will reuse a cached 'Visual Studio 16 2019' generator.
    echo Building kit-cae schemas...
    if exist "deps\kit-cae\usdSchema\_build" rmdir /s /q "deps\kit-cae\usdSchema\_build"
    if exist "deps\kit-cae\usdSchema\_install" rmdir /s /q "deps\kit-cae\usdSchema\_install"
    call deps\kit-cae\repo.bat schema --vs2022
    if errorlevel 1 ( echo CAE schema build failed! & exit /b 1 )
    REM repo.bat schema's underlying cmake step has historically returned 0 even
    REM when configure fails, so explicitly verify the expected install output.
    if not exist "deps\kit-cae\usdSchema\_install\windows-x86_64\release" (
        echo CAE schema build produced no _install output - likely a CMake/VS toolchain error.
        exit /b 1
    )

    REM 3. Build kit-cae extensions
    echo Building kit-cae extensions...
    call deps\kit-cae\repo.bat build
    if errorlevel 1 ( echo CAE build failed! & exit /b 1 )

    REM 4. Precache extensions (must run after kit-cae is built)
    echo Precaching extensions...
    call repo.bat build -u
    if errorlevel 1 ( echo Precache failed! & exit /b 1 )

    REM 5. Build the DSX application
    echo Building DSX application...
    call repo.bat build -r
    if errorlevel 1 ( echo Build failed! & exit /b 1 )
)

REM DSX uses its own web UI, so the built-in chat widget window is not needed.
set "WIDGET_TOML=deps\kit-usd-agents\source\extensions\omni.ai.chat_usd.bundle\config\extension.toml"
if exist "%WIDGET_TOML%" (
    powershell -Command "(Get-Content '%WIDGET_TOML%') -replace '\"omni.ai.langchain.widget.core\" = \{ version = \"3.0.0\" \}', '\"omni.ai.langchain.widget.core\" = { version = \"3.0.0\", optional = true }' | Set-Content '%WIDGET_TOML%'"
)

REM Run the streaming version with no window
call repo.bat launch dsx_streaming.kit -- --no-window %*
