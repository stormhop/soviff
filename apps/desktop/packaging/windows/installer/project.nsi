Unicode true

!ifndef PRODUCT_VERSION
  !define PRODUCT_VERSION "0.1.0"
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

RequestExecutionLevel user
ManifestDPIAware true

!include "MUI2.nsh"

!define MUI_ICON "..\..\icon.ico"
!define MUI_UNICON "..\..\icon.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Welcome to Soviff"
!define MUI_WELCOMEPAGE_TEXT "Local Git diff, review and coding agent workspace.$\r$\n$\r$\nSoviff installs for your Windows account. Click Next to choose where to install it."
!define MUI_FINISHPAGE_TITLE "Soviff is ready"
!define MUI_FINISHPAGE_TEXT "Launch Soviff now, or find it later in the Start menu."
!define MUI_FINISHPAGE_NOREBOOTSUPPORT
!define MUI_FINISHPAGE_RUN "$INSTDIR\${PRODUCT_EXECUTABLE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${PRODUCT_NAME}"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "English"

Name "${PRODUCT_NAME}"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT_NAME}"
ShowInstDetails hide
ShowUninstDetails hide

Section
    SetShellVarContext current
    ReadRegStr $0 HKCU "${UNINST_KEY}" "InstallLocation"
    StrCmp $0 "$INSTDIR" install
    IfFileExists "$INSTDIR\${PRODUCT_EXECUTABLE}" occupied
    IfFileExists "$INSTDIR\soviff.exe" occupied
    IfFileExists "$INSTDIR\uninstall.exe" occupied install
    occupied:
    MessageBox MB_OK|MB_ICONSTOP "Choose another folder to avoid overwriting existing files." /SD IDOK
    Abort
    install:
    SetOutPath "$INSTDIR"

    File "/oname=${PRODUCT_EXECUTABLE}" "${EXECUTABLE_PATH}"
    File "/oname=soviff.exe" "${CLI_EXECUTABLE_PATH}"

    CreateShortcut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXECUTABLE}"
    CreateShortcut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${PRODUCT_EXECUTABLE}"

    WriteUninstaller "$INSTDIR\uninstall.exe"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayName" "${PRODUCT_NAME}"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
    WriteRegStr HKCU "${UNINST_KEY}" "Publisher" "${COMPANY_NAME}"
    WriteRegStr HKCU "${UNINST_KEY}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINST_KEY}" "DisplayIcon" "$INSTDIR\${PRODUCT_EXECUTABLE}"
    WriteRegStr HKCU "${UNINST_KEY}" "UninstallString" '"$INSTDIR\uninstall.exe"'
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINST_KEY}" "NoRepair" 1
SectionEnd

Section "uninstall"
    SetShellVarContext current

    Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
    Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
    Delete "$INSTDIR\${PRODUCT_EXECUTABLE}"
    Delete "$INSTDIR\soviff.exe"
    Delete "$INSTDIR\uninstall.exe"
    RMDir "$INSTDIR"

    DeleteRegKey HKCU "${UNINST_KEY}"
SectionEnd
