Unicode true

!ifndef PRODUCT_VERSION
  !define PRODUCT_VERSION "0.1.1"
!endif
!ifndef ARCH
  !define ARCH "amd64"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "..\..\..\build\bin\soviff-${PRODUCT_VERSION}-windows-${ARCH}-installer.exe"
!endif
!ifndef EXECUTABLE_PATH
  !define EXECUTABLE_PATH "..\..\..\build\bin\soviff-desktop.exe"
!endif
!ifndef CLI_EXECUTABLE_PATH
  !define CLI_EXECUTABLE_PATH "..\..\..\build\bin\soviff.exe"
!endif

!define PRODUCT_NAME "Soviff"
!define COMPANY_NAME "Soviff"
!define PRODUCT_EXECUTABLE "soviff-desktop.exe"
!define UNINST_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${PRODUCT_NAME}"

!searchparse /noerrors "${PRODUCT_VERSION}-" "" PRODUCT_VERSION_NUMERIC "-"

VIProductVersion "${PRODUCT_VERSION_NUMERIC}.0"
VIFileVersion    "${PRODUCT_VERSION_NUMERIC}.0"

VIAddVersionKey "CompanyName"     "${COMPANY_NAME}"
VIAddVersionKey "FileDescription" "${PRODUCT_NAME} Installer"
VIAddVersionKey "ProductVersion"  "${PRODUCT_VERSION}"
VIAddVersionKey "FileVersion"     "${PRODUCT_VERSION}"
VIAddVersionKey "ProductName"     "${PRODUCT_NAME}"
VIAddVersionKey "LegalCopyright"  "Copyright 2026 Soviff. Apache License 2.0"

RequestExecutionLevel user
ManifestDPIAware true

!include "LogicLib.nsh"
!include "FileFunc.nsh"

Icon "..\..\icon.ico"
UninstallIcon "..\..\icon.ico"
Page instfiles
UninstPage instfiles

!system 'node build-setup.mjs ${ARCH} "${EXECUTABLE_PATH}" "${CLI_EXECUTABLE_PATH}"' = 0

Name "${PRODUCT_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT_NAME}"
ShowInstDetails hide
ShowUninstDetails hide

Var Params
Var Report
Var StageDir

!define RUNTIME_KEY "Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"

!macro OpenSetup mode
    ${GetParameters} $Params
    ${If} ${Silent}
        ClearErrors
        ${GetOptions} $Params "/PROGRESS" $0
        ${IfNot} ${Errors}
            System::Call 'kernel32::GetStdHandle(i -11) p.r0'
            StrCpy $Report $0
        ${EndIf}
        Return
    ${EndIf}
    InitPluginsDir
    ClearErrors
    File "/oname=$PLUGINSDIR\Setup.exe" "tmp\setup-${ARCH}.exe"
    ExecWait '"$PLUGINSDIR\Setup.exe" "$EXEPATH" "$INSTDIR" "${PRODUCT_VERSION}" "${mode}"' $0
    ${If} ${Errors}
        MessageBox MB_OK|MB_ICONSTOP "Soviff Setup could not start. Check your temporary folder and try again."
        StrCpy $0 2
    ${EndIf}
    SetErrorLevel $0
    Quit
!macroend

!macro Stage id
    ${If} $Report != ""
        FileWrite $Report "${id}"
    ${EndIf}
!macroend

!macro Fail code
    SetErrorLevel ${code}
    Abort
!macroend

!macro Replace file
    StrCpy $1 "$StageDir\${file}"
    StrCpy $2 "$INSTDIR\${file}"
    System::Call 'kernel32::MoveFileExW(w r1, w r2, i 1) i.r0'
    ${If} $0 == 0
        !insertmacro Fail 13
    ${EndIf}
!macroend

Function .onInit
    !insertmacro OpenSetup install
FunctionEnd

Function un.onInit
    !insertmacro OpenSetup uninstall
FunctionEnd

Function ClearStage
    ${If} $StageDir != ""
        SetOutPath "$INSTDIR"
        Delete "$StageDir\${PRODUCT_EXECUTABLE}"
        Delete "$StageDir\soviff.exe"
        RMDir "$StageDir"
        StrCpy $StageDir ""
    ${EndIf}
FunctionEnd

Function .onInstFailed
    Call ClearStage
FunctionEnd

Section
    SetShellVarContext current

    !insertmacro Stage 1
    ReadRegStr $0 HKLM "SOFTWARE\WOW6432Node\${RUNTIME_KEY}" "pv"
    ${If} $0 == ""
        ReadRegStr $0 HKCU "Software\${RUNTIME_KEY}" "pv"
    ${EndIf}
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
        !insertmacro Fail 11
    ${EndIf}

    ReadRegStr $0 HKCU "${UNINST_KEY}" "InstallLocation"
    ${If} $0 != "$INSTDIR"
        ${If} ${FileExists} "$INSTDIR\${PRODUCT_EXECUTABLE}"
        ${OrIf} ${FileExists} "$INSTDIR\soviff.exe"
        ${OrIf} ${FileExists} "$INSTDIR\uninstall.exe"
            !insertmacro Fail 17
        ${EndIf}
    ${EndIf}

    !insertmacro Stage 2
    ClearErrors
    System::Call 'kernel32::GetCurrentProcessId() i.r1'
    SetOutPath "$INSTDIR\.soviff-setup-$1"
    ${If} ${Errors}
        !insertmacro Fail 12
    ${EndIf}
    StrCpy $StageDir "$INSTDIR\.soviff-setup-$1"
    File "/oname=${PRODUCT_EXECUTABLE}" "${EXECUTABLE_PATH}"
    File "/oname=soviff.exe" "${CLI_EXECUTABLE_PATH}"
    ${If} ${Errors}
        !insertmacro Fail 12
    ${EndIf}
    SetOutPath "$INSTDIR"
    !insertmacro Replace "soviff.exe"
    !insertmacro Replace "${PRODUCT_EXECUTABLE}"
    Call ClearStage

    !insertmacro Stage 3
    ClearErrors
    WriteUninstaller "$INSTDIR\uninstall.exe"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${PRODUCT_NAME}"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
    WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${COMPANY_NAME}"
    WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${PRODUCT_EXECUTABLE}"
    WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
    ${If} ${Errors}
        !insertmacro Fail 15
    ${EndIf}

    !insertmacro Stage 4
    CreateShortcut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXECUTABLE}"
    ${If} ${Errors}
        !insertmacro Fail 14
    ${EndIf}
    ${GetOptions} $Params "/NODESKTOP" $0
    ${If} ${Errors}
        ClearErrors
        CreateShortcut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXECUTABLE}"
        ${If} ${Errors}
            !insertmacro Fail 14
        ${EndIf}
    ${EndIf}
    SetErrorLevel 0
SectionEnd

Section "uninstall"
    SetShellVarContext current

    !insertmacro Stage 5
    Delete "$INSTDIR\${PRODUCT_EXECUTABLE}"
    Delete "$INSTDIR\soviff.exe"
    ${If} ${FileExists} "$INSTDIR\${PRODUCT_EXECUTABLE}"
    ${OrIf} ${FileExists} "$INSTDIR\soviff.exe"
        !insertmacro Fail 21
    ${EndIf}

    !insertmacro Stage 6
    ReadRegStr $0 HKCU "${UNINST_KEY}" "InstallLocation"
    ${If} $0 == "$INSTDIR"
        Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
        Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
    ${EndIf}

    !insertmacro Stage 7
    Delete "$INSTDIR\uninstall.exe"
    ${If} ${FileExists} "$INSTDIR\uninstall.exe"
        !insertmacro Fail 22
    ${EndIf}
    ${If} $0 == "$INSTDIR"
        DeleteRegKey HKCU "${UNINST_KEY}"
    ${EndIf}
    SetOutPath "$TEMP"
    RMDir "$INSTDIR"
    SetErrorLevel 0
SectionEnd
