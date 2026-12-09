!include nsDialogs.nsh
!include LogicLib.nsh
!ifndef CHATTER_STARTUP_NAME
  !define CHATTER_STARTUP_NAME "Chatter"
!endif
!define CHATTER_RUN "Software\Microsoft\Windows\CurrentVersion\Run"
!define CHATTER_APPROVED "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"

; UAC callbacks execute in the original user's process, including credential elevation.
!macro ChatterStartupFunctions PREFIX
!if "${PREFIX}" == ""
Function ${PREFIX}ChatterWriteStartup
  ${If} $2 == ${BST_CHECKED}
    WriteRegStr HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}" '$\"$1$\"'
    WriteRegBin HKCU "${CHATTER_APPROVED}" "${CHATTER_STARTUP_NAME}" 020000000000000000000000
  ${Else}
    DeleteRegValue HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}"
    DeleteRegValue HKCU "${CHATTER_APPROVED}" "${CHATTER_STARTUP_NAME}"
  ${EndIf}
  ReadRegStr $0 HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}"
  StrCpy $3 ""
  ${If} $2 == ${BST_CHECKED}
    ${If} $0 != '$\"$1$\"'
      StrCpy $3 "error"
    ${EndIf}
  ${ElseIf} $0 != ""
    StrCpy $3 "error"
  ${EndIf}
FunctionEnd

Function ChatterWriteLanguage
  StrCpy $3 ""
  SetShellVarContext current
  ; Interactive installs refresh this first-launch default. The application
  ; preserves its existing language preference, and silent updates skip this hook.
  CreateDirectory "$APPDATA\${APP_PACKAGE_NAME}"
  ClearErrors
  GetTempFileName $4 "$APPDATA\${APP_PACKAGE_NAME}"
  FileOpen $5 "$4" w
  ${If} ${Errors}
    StrCpy $3 "error"
  ${Else}
    FileWrite $5 '{"language":"$2"}'
    ${If} ${Errors}
      StrCpy $3 "error"
    ${EndIf}
    FileClose $5
    ${If} $3 != "error"
      System::Call 'kernel32::MoveFileEx(t "$4", t "$APPDATA\${APP_PACKAGE_NAME}\installer-settings.json", i 1) i.r0'
      ${If} $0 == 0
        StrCpy $3 "error"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  Delete "$4"
  ${If} $installMode == "all"
    SetShellVarContext all
  ${EndIf}
FunctionEnd

!else
Function ${PREFIX}ChatterRemoveStartup
  ReadRegStr $0 HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}"
  ${If} $0 == '$\"$1$\"'
  ${OrIf} $0 == "$1"
    DeleteRegValue HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}"
    DeleteRegValue HKCU "${CHATTER_APPROVED}" "${CHATTER_STARTUP_NAME}"
  ${EndIf}
FunctionEnd
!endif
!macroend

!ifndef BUILD_UNINSTALLER
; Generate resources for every invocation, including direct electron-builder builds.
!system 'node "${PROJECT_DIR}/scripts/generate-installer-locales.cjs"' = 0
!define MUI_BGCOLOR FFFFFF
!define MUI_TEXTCOLOR 0F1D30
!define MUI_CUSTOMFUNCTION_GUIINIT ChatterGuiInit
Var ChatterPage
Var ChatterLanguageStep
Var ChatterWindowsLabel
Var ChatterLanguageCode
Var ChatterLanguageChosen
Var ChatterLanguageTitleControl
Var ChatterLanguageHelpControl
Var ChatterLanguageLabelControl
Var ChatterLanguageSelect
Var ChatterScopeChoice
Var ChatterOptionsDraft
Var ChatterFont
Var ChatterTitleFont
Var ChatterBrandFont
Var ChatterStep1
Var ChatterStep2
Var ChatterStep3
Var ChatterStage
Var ChatterScope
Var ChatterFolder
Var ChatterStartup
Var ChatterShortcut
Var ChatterPath
Var ChatterStartupChoice
Var ChatterShortcutChoice
Var ChatterOptionsChosen
Var ChatterLaunch

; Dialog units keep spacing proportional to Windows' font/DPI scaling.
!macro ChatterMove HANDLE X Y WIDTH HEIGHT
  System::Call '*(i ${X}, i ${Y}, i ${WIDTH}, i ${HEIGHT}) p.r8'
  System::Call 'user32::MapDialogRect(p $HWNDPARENT, p r8)'
  System::Call '*$8(i .r4, i .r5, i .r6, i .r7)'
  System::Free $8
  System::Call 'user32::MoveWindow(p ${HANDLE}, i r4, i r5, i r6, i r7, i 1)'
!macroend

!macro ChatterLabel X Y W H TEXT FONT COLOR
  ${NSD_CreateLabel} ${X}u ${Y}u ${W}u ${H}u "${TEXT}"
  Pop $0
  SendMessage $0 ${WM_SETFONT} ${FONT} 1
  SetCtlColors $0 ${COLOR} FFFFFF
!macroend

!macro ChatterHide ID
  GetDlgItem $0 $HWNDPARENT ${ID}
  ShowWindow $0 ${SW_HIDE}
!macroend

!macro ChatterSidebar Y H TEXT FONT OUT
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "${TEXT}", i 0x50000000, i 0, i 0, i 0, i 0, p $HWNDPARENT, p 0, p 0, p 0) p.r0'
  StrCpy ${OUT} $0
  !insertmacro ChatterMove ${OUT} 16 ${Y} 105 ${H}
  SendMessage ${OUT} ${WM_SETFONT} ${FONT} 1
  SetCtlColors ${OUT} 72869F E8EDF4
!macroend

!macro customWelcomePage
  !include installer-mode.nsh
  Page custom ChatterLanguage ChatterLanguageLeave
!macroend
!macro customPageAfterChangeDir
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW ChatterProgress
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE ChatterInstalled
!macroend
!macro customFinishPage
  Page custom ChatterFinish ChatterFinishLeave
!macroend
!macro customInit
  ; Keep the paired stock helper generated with its reused leave callback.
  GetFunctionAddress $0 ChatterStockPre
  Call ChatterDetectLanguage
  Call ChatterLoadTranslations
  StrCpy $ChatterStartupChoice ${BST_UNCHECKED}
  StrCpy $ChatterShortcutChoice ${BST_CHECKED}
  ReadRegStr $0 HKCU "${CHATTER_RUN}" "${CHATTER_STARTUP_NAME}"
  ${If} $0 != ""
    System::Alloc 12
    Pop $0
    System::Call 'advapi32::RegGetValue(p 0x80000001, t "${CHATTER_APPROVED}", t "${CHATTER_STARTUP_NAME}", i 8, p 0, p r0, *i 12) i.r1'
    ${If} $1 == 0
      System::Call '*$0(i .r1)'
    ${Else}
      StrCpy $1 2
    ${EndIf}
    System::Free $0
    ${If} $1 != 3
    ${AndIf} $1 != 7
      StrCpy $ChatterStartupChoice ${BST_CHECKED}
    ${EndIf}
  ${EndIf}
!macroend
!macro customInstall
  ${If} $ChatterLanguageChosen == "1"
    StrCpy $2 $ChatterLanguageCode
    !insertmacro UAC_AsUser_Call Function ChatterWriteLanguage ${UAC_SYNCREGISTERS}
    ${If} $3 == "error"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$ChatterLanguageError"
    ${EndIf}
  ${EndIf}
  ; Silent updates preserve the existing preferences.
  ${If} $ChatterOptionsChosen == "1"
    ${If} $ChatterShortcutChoice == ${BST_UNCHECKED}
      Delete "$newDesktopLink"
    ${Else}
      CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
      WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${EndIf}
    StrCpy $1 "$appExe"
    StrCpy $2 $ChatterStartupChoice
    !insertmacro UAC_AsUser_Call Function ChatterWriteStartup ${UAC_SYNCREGISTERS}
    ${If} $3 == "error"
      MessageBox MB_OK|MB_ICONEXCLAMATION "$ChatterStartupError"
    ${EndIf}
  ${EndIf}
!macroend

!macro customHeader
!include installer-locales.nsh
!insertmacro ChatterStartupFunctions ""

Function ChatterPrimaryButton
  GetDlgItem $0 $HWNDPARENT 1
  System::Call 'user32::GetClientRect(p r0, @r1)'
  System::Call '*$1(i, i, i .r2, i .r3)'
  System::Call 'user32::GetDC(p r0) p.r4'
  System::Call 'gdi32::CreateCompatibleDC(p r4) p.r5'
  System::Call 'gdi32::CreateCompatibleBitmap(p r4, i r2, i r3) p.r6'
  System::Call 'gdi32::SelectObject(p r5, p r6) p.r7'
  System::Call 'gdi32::CreateSolidBrush(i 0x4D2D12) p.r8'
  System::Call 'user32::FillRect(p r5, p r1, p r8)'
  System::Call 'gdi32::DeleteObject(p r8)'
  System::Call 'gdi32::SelectObject(p r5, p $ChatterFont) p.r8'
  System::Call 'gdi32::SetTextColor(p r5, i 0xFFFFFF)'
  System::Call 'gdi32::SetBkMode(p r5, i 1)'
  System::Call 'user32::GetWindowText(p r0, t .r9, i ${NSIS_MAX_STRLEN})'
  System::Call 'user32::DrawText(p r5, t r9, i -1, p r1, i 0x25)'
  System::Call 'gdi32::SelectObject(p r5, p r8)'
  System::Call 'gdi32::SelectObject(p r5, p r7)'
  System::Call 'gdi32::DeleteDC(p r5)'
  System::Call 'user32::ReleaseDC(p r0, p r4)'
  ${NSD_AddStyle} $0 ${BS_BITMAP}
  SendMessage $0 ${BM_SETIMAGE} ${IMAGE_BITMAP} $6 $9
  ${If} $9 != 0
    System::Call 'gdi32::DeleteObject(p r9)'
  ${EndIf}
FunctionEnd

Function ChatterGuiInit
  ; Keep the completed installation page until the user presses Next.
  SetAutoClose false
  CreateFont $ChatterFont "Segoe UI" 9
  CreateFont $ChatterTitleFont "Segoe UI" 17 600
  CreateFont $ChatterBrandFont "Segoe UI" 20 600
  SetCtlColors $HWNDPARENT 0F1D30 FFFFFF
  ; Retain the stock wizard's centered position while changing its dimensions.
  System::Call '*(i 0, i 0, i 0, i 0) p.r9'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i .r0, i .r1, i .r2, i .r3)'
  IntOp $R0 $0 + $2
  IntOp $R0 $R0 / 2
  IntOp $R1 $1 + $3
  IntOp $R1 $R1 / 2
  ; Size the client area first, then include the native title bar and borders.
  System::Call '*$9(i 0, i 0, i 456, i 320)'
  System::Call 'user32::MapDialogRect(p $HWNDPARENT, p r9)'
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i ${GWL_STYLE}) i.r4'
  System::Call 'user32::GetWindowLong(p $HWNDPARENT, i ${GWL_EXSTYLE}) i.r5'
  System::Call 'user32::AdjustWindowRectEx(p r9, i r4, i 0, i r5)'
  System::Call '*$9(i .r0, i .r1, i .r2, i .r3)'
  IntOp $2 $2 - $0
  IntOp $3 $3 - $1
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i 0, i 0, i r2, i r3, i 0x16)'
  System::Call 'user32::GetWindowRect(p $HWNDPARENT, p r9)'
  System::Call '*$9(i .r0, i .r1, i .r2, i .r3)'
  System::Free $9
  IntOp $2 $2 - $0
  IntOp $2 $2 / 2
  IntOp $3 $3 - $1
  IntOp $3 $3 / 2
  IntOp $R0 $R0 - $2
  IntOp $R1 $R1 - $3
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i $R0, i $R1, i 0, i 0, i 0x15)'
  GetDlgItem $0 $HWNDPARENT 1
  !insertmacro ChatterMove $0 361 278 82 24
  SendMessage $0 ${WM_SETFONT} $ChatterFont 1
  GetDlgItem $0 $HWNDPARENT 2
  !insertmacro ChatterMove $0 290 278 64 24
  SendMessage $0 ${WM_SETFONT} $ChatterFont 1
  GetDlgItem $0 $HWNDPARENT 3
  !insertmacro ChatterMove $0 214 278 68 24
  SendMessage $0 ${WM_SETFONT} $ChatterFont 1
  ShowWindow $0 ${SW_HIDE}
  !insertmacro ChatterHide 1256
  !insertmacro ChatterHide 1028
  !insertmacro ChatterHide 1034
  !insertmacro ChatterHide 1035
  !insertmacro ChatterHide 1036
  !insertmacro ChatterHide 1037
  !insertmacro ChatterHide 1038
  !insertmacro ChatterHide 1039
  !insertmacro ChatterHide 1045
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "", i 0x50000000, i 0, i 0, i 0, i 0, p $HWNDPARENT, p 0, p 0, p 0) p.r0'
  !insertmacro ChatterMove $0 0 0 124 320
  SetCtlColors $0 122D4D E8EDF4
  !insertmacro ChatterSidebar 23 30 "Chatter" $ChatterBrandFont $0
  SetCtlColors $0 122D4D E8EDF4
  !insertmacro ChatterSidebar 55 18 "$ChatterWindows" $ChatterFont $ChatterWindowsLabel
  !insertmacro ChatterSidebar 94 19 "$ChatterStepLanguage" $ChatterFont $ChatterLanguageStep
  !insertmacro ChatterSidebar 120 19 "$ChatterStepOptions" $ChatterFont $ChatterStep1
  !insertmacro ChatterSidebar 146 19 "$ChatterStepInstall" $ChatterFont $ChatterStep2
  !insertmacro ChatterSidebar 172 19 "$ChatterStepFinish" $ChatterFont $ChatterStep3
  !insertmacro ChatterSidebar 281 20 "Chatter Desktop · ${VERSION}" $ChatterFont $0
FunctionEnd

Function ChatterPageLayout
  !insertmacro ChatterMove $ChatterPage 124 0 332 265
  SendMessage $HWNDPARENT ${WM_SETTEXT} 0 "STR:$ChatterCaption"
  SendMessage $ChatterWindowsLabel ${WM_SETTEXT} 0 "STR:$ChatterWindows"
  SendMessage $ChatterLanguageStep ${WM_SETTEXT} 0 "STR:✓  $ChatterStepLanguage"
  SetCtlColors $ChatterLanguageStep 72869F E8EDF4
  GetDlgItem $0 $HWNDPARENT 2
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterCancelLabel"
  GetDlgItem $0 $HWNDPARENT 3
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterBackLabel"
  SendMessage $ChatterStep1 ${WM_SETTEXT} 0 "STR:○  $ChatterStepOptions"
  SendMessage $ChatterStep2 ${WM_SETTEXT} 0 "STR:○  $ChatterStepInstall"
  SendMessage $ChatterStep3 ${WM_SETTEXT} 0 "STR:○  $ChatterStepFinish"
  SetCtlColors $ChatterPage 0F1D30 FFFFFF
  !insertmacro ChatterHide 3
  SetCtlColors $ChatterStep1 72869F E8EDF4
  SetCtlColors $ChatterStep2 72869F E8EDF4
  SetCtlColors $ChatterStep3 72869F E8EDF4
  ${If} $ChatterStage == -1
    SendMessage $ChatterLanguageStep ${WM_SETTEXT} 0 "STR:●  $ChatterStepLanguage"
    SetCtlColors $ChatterLanguageStep 122D4D E8EDF4
  ${ElseIf} $ChatterStage == 0
    GetDlgItem $0 $HWNDPARENT 3
    ShowWindow $0 ${SW_SHOW}
    SendMessage $ChatterStep1 ${WM_SETTEXT} 0 "STR:●  $ChatterStepOptions"
    SetCtlColors $ChatterStep1 122D4D E8EDF4
  ${ElseIf} $ChatterStage == 1
    SendMessage $ChatterStep1 ${WM_SETTEXT} 0 "STR:✓  $ChatterStepOptions"
    SendMessage $ChatterStep2 ${WM_SETTEXT} 0 "STR:●  $ChatterStepInstall"
    SetCtlColors $ChatterStep2 122D4D E8EDF4
  ${Else}
    SendMessage $ChatterStep1 ${WM_SETTEXT} 0 "STR:✓  $ChatterStepOptions"
    SendMessage $ChatterStep2 ${WM_SETTEXT} 0 "STR:✓  $ChatterStepInstall"
    SendMessage $ChatterStep3 ${WM_SETTEXT} 0 "STR:●  $ChatterStepFinish"
    SetCtlColors $ChatterStep3 122D4D E8EDF4
  ${EndIf}
FunctionEnd

Function ChatterLanguage
  ${If} ${UAC_IsInnerInstance}
  ${AndIf} ${UAC_IsAdmin}
    !insertmacro UAC_AsUser_GetGlobal $ChatterLanguageCode $ChatterLanguageCode
    !insertmacro UAC_AsUser_GetGlobal $ChatterLanguageChosen $ChatterLanguageChosen
    Call ChatterLoadTranslations
    Abort
  ${EndIf}
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  nsDialogs::Create 1018
  Pop $ChatterPage
  StrCpy $ChatterStage -1
  Call ChatterPageLayout
  !insertmacro ChatterLabel 20 24 294 24 "$ChatterLanguageTitle" $ChatterTitleFont 0F1D30
  StrCpy $ChatterLanguageTitleControl $0
  !insertmacro ChatterLabel 20 58 294 44 "$ChatterLanguageHelp" $ChatterFont 3D5A7A
  StrCpy $ChatterLanguageHelpControl $0
  !insertmacro ChatterLabel 20 110 290 16 "$ChatterLanguageLabel" $ChatterFont 0F1D30
  StrCpy $ChatterLanguageLabelControl $0
  ${NSD_CreateDropList} 20u 132u 290u 190u ""
  Pop $ChatterLanguageSelect
  SendMessage $ChatterLanguageSelect ${WM_SETFONT} $ChatterFont 1
  Call ChatterAddLanguages
  ${NSD_OnChange} $ChatterLanguageSelect ChatterLanguageSelected
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterNextLabel"
  Call ChatterPrimaryButton
  nsDialogs::Show
FunctionEnd

Function ChatterRefreshLanguage
  Call ChatterPageLayout
  SendMessage $ChatterLanguageTitleControl ${WM_SETTEXT} 0 "STR:$ChatterLanguageTitle"
  SendMessage $ChatterLanguageLabelControl ${WM_SETTEXT} 0 "STR:$ChatterLanguageLabel"
  SendMessage $ChatterLanguageHelpControl ${WM_SETTEXT} 0 "STR:$ChatterLanguageHelp"
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterNextLabel"
  Call ChatterPrimaryButton
FunctionEnd

Function ChatterLanguageLeave
  StrCpy $ChatterLanguageChosen 1
FunctionEnd

Function ChatterRememberOptions
  ${NSD_GetText} $ChatterFolder $ChatterPath
  ${NSD_GetState} $ChatterStartup $ChatterStartupChoice
  ${NSD_GetState} $ChatterShortcut $ChatterShortcutChoice
  ${NSD_GetText} $ChatterScope $0
  ${If} $0 == "$ChatterAll"
    StrCpy $ChatterScopeChoice "all"
  ${Else}
    StrCpy $ChatterScopeChoice "user"
  ${EndIf}
  StrCpy $ChatterOptionsDraft 1
FunctionEnd

Function ChatterOptions
  ${If} ${UAC_IsInnerInstance}
  ${AndIf} ${UAC_IsAdmin}
    !insertmacro setInstallModePerAllUsers
    !insertmacro UAC_AsUser_GetGlobal $ChatterPath $ChatterPath
    !insertmacro UAC_AsUser_GetGlobal $ChatterStartupChoice $ChatterStartupChoice
    !insertmacro UAC_AsUser_GetGlobal $ChatterShortcutChoice $ChatterShortcutChoice
    !insertmacro UAC_AsUser_GetGlobal $ChatterOptionsChosen $ChatterOptionsChosen
    ${If} $ChatterOptionsChosen == "1"
      StrCpy $INSTDIR $ChatterPath
      Abort
    ${EndIf}
  ${EndIf}
  ${If} ${isUpdated}
    Abort
  ${EndIf}
  ${If} $ChatterOptionsDraft == "1"
    StrCpy $INSTDIR $ChatterPath
  ${ElseIf} $installMode == "all"
    StrCpy $ChatterScopeChoice "all"
  ${Else}
    StrCpy $ChatterScopeChoice "user"
  ${EndIf}
  nsDialogs::Create 1018
  Pop $ChatterPage
  ${NSD_OnBack} ChatterRememberOptions
  StrCpy $ChatterStage 0
  Call ChatterPageLayout
  !insertmacro ChatterLabel 20 24 294 24 "$ChatterOptionsTitle" $ChatterTitleFont 0F1D30
  !insertmacro ChatterLabel 20 54 294 20 "$ChatterOptionsHelp" $ChatterFont 3D5A7A
  !insertmacro ChatterLabel 20 91 294 14 "$ChatterScopeText" $ChatterFont 0F1D30
  ${NSD_CreateDropList} 20u 109u 290u 70u ""
  Pop $ChatterScope
  SendMessage $ChatterScope ${WM_SETFONT} $ChatterFont 1
  ${NSD_CB_AddString} $ChatterScope "$ChatterUser"
  ${NSD_CB_AddString} $ChatterScope "$ChatterAll"
  ${If} $ChatterScopeChoice == "all"
    ${NSD_CB_SelectString} $ChatterScope "$ChatterAll"
  ${Else}
    ${NSD_CB_SelectString} $ChatterScope "$ChatterUser"
  ${EndIf}
  ${NSD_OnChange} $ChatterScope ChatterScopeChanged
  !insertmacro ChatterLabel 20 147 290 14 "$ChatterFolderText" $ChatterFont 0F1D30
  ${NSD_CreateDirRequest} 20u 166u 232u 23u "$INSTDIR"
  Pop $ChatterFolder
  SendMessage $ChatterFolder ${WM_SETFONT} $ChatterFont 1
  ${NSD_CreateBrowseButton} 258u 166u 52u 23u "$ChatterBrowse"
  Pop $0
  SendMessage $0 ${WM_SETFONT} $ChatterFont 1
  ${NSD_OnClick} $0 ChatterBrowseFolder
  ${NSD_CreateCheckbox} 20u 211u 292u 18u "$ChatterStartupText"
  Pop $ChatterStartup
  SetCtlColors $ChatterStartup 0F1D30 FFFFFF
  SendMessage $ChatterStartup ${WM_SETFONT} $ChatterFont 1
  ${NSD_SetState} $ChatterStartup $ChatterStartupChoice
  ${NSD_CreateCheckbox} 20u 234u 292u 18u "$ChatterShortcutText"
  Pop $ChatterShortcut
  SetCtlColors $ChatterShortcut 0F1D30 FFFFFF
  SendMessage $ChatterShortcut ${WM_SETFONT} $ChatterFont 1
  ${NSD_SetState} $ChatterShortcut $ChatterShortcutChoice
  ${NSD_CreateCheckbox} 0 0 0 0 ""
  Pop $MultiUser.InstallModePage.AllUsers
  ShowWindow $MultiUser.InstallModePage.AllUsers ${SW_HIDE}
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterInstallLabel"
  Call ChatterPrimaryButton
  nsDialogs::Show
FunctionEnd

Function ChatterScopeChanged
  Pop $0
  ${NSD_GetText} $ChatterScope $1
  ${If} $1 == "$ChatterAll"
    StrCpy $INSTDIR "$PROGRAMFILES\${APP_FILENAME}"
    ${If} ${RunningX64}
      StrCpy $INSTDIR "$PROGRAMFILES64\${APP_FILENAME}"
    ${EndIf}
    ${If} $perMachineInstallationFolder != ""
      StrCpy $INSTDIR $perMachineInstallationFolder
    ${EndIf}
  ${Else}
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_FILENAME}"
    ${If} $perUserInstallationFolder != ""
      StrCpy $INSTDIR $perUserInstallationFolder
    ${EndIf}
  ${EndIf}
  ${NSD_SetText} $ChatterFolder "$INSTDIR"
FunctionEnd

Function ChatterBrowseFolder
  Pop $0
  ${NSD_GetText} $ChatterFolder $1
  nsDialogs::SelectFolderDialog "$ChatterFolderText" "$1"
  Pop $1
  ${If} $1 != "error"
    ${NSD_SetText} $ChatterFolder "$1"
  ${EndIf}
FunctionEnd

Function ChatterOptionsLeave
  Call ChatterRememberOptions
  ; NSIS GetFullPathName requires the directory to exist. The Win32 API also
  ; normalizes new destinations, which the install section creates later.
  System::Call 'kernel32::GetFullPathName(t "$ChatterPath", i ${NSIS_MAX_STRLEN}, t .r3, p 0) i.r4'
  StrCpy $ChatterPath $3
  ${GetRoot} "$ChatterPath" $0
  StrLen $1 $ChatterPath
  StrLen $2 $0
  IntOp $2 $2 + 1
  ${If} $4 == 0
  ${OrIf} $4 >= ${NSIS_MAX_STRLEN}
  ${OrIf} $0 == ""
  ${OrIf} $1 <= $2
    MessageBox MB_OK|MB_ICONEXCLAMATION "$ChatterFolderError"
    Abort
  ${EndIf}
  ${NSD_GetState} $ChatterStartup $ChatterStartupChoice
  ${NSD_GetState} $ChatterShortcut $ChatterShortcutChoice
  StrCpy $ChatterOptionsChosen "1"
  ${NSD_GetText} $ChatterScope $1
  ${If} $1 == "$ChatterAll"
    ${NSD_SetState} $MultiUser.InstallModePage.AllUsers ${BST_CHECKED}
  ${Else}
    ${NSD_SetState} $MultiUser.InstallModePage.AllUsers ${BST_UNCHECKED}
  ${EndIf}
  Call ChatterStockLeave
  StrCpy $INSTDIR $ChatterPath
FunctionEnd

Function ChatterProgress
  StrCpy $ChatterPage $mui.InstFilesPage
  StrCpy $ChatterStage 1
  Call ChatterPageLayout
  !insertmacro ChatterMove $mui.InstFilesPage.ProgressBar 20 107 290 8
  System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w "", w "")'
  SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 0x4D2D12
  !insertmacro ChatterMove $mui.InstFilesPage.Text 20 125 290 20
  SendMessage $mui.InstFilesPage.Text ${WM_SETFONT} $ChatterFont 1
  SetCtlColors $mui.InstFilesPage.Text 3D5A7A FFFFFF
  ShowWindow $mui.InstFilesPage.ShowLogButton ${SW_HIDE}
  ShowWindow $mui.InstFilesPage.Log ${SW_HIDE}
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "$ChatterInstalling", i 0x50000000, i 0, i 0, i 0, i 0, p $ChatterPage, p 0, p 0, p 0) p.r0'
  !insertmacro ChatterMove $0 20 24 294 26
  SendMessage $0 ${WM_SETFONT} $ChatterTitleFont 1
  SetCtlColors $0 0F1D30 FFFFFF
  System::Call 'user32::CreateWindowEx(i 0, t "STATIC", t "$ChatterWait", i 0x50000000, i 0, i 0, i 0, i 0, p $ChatterPage, p 0, p 0, p 0) p.r0'
  !insertmacro ChatterMove $0 20 55 294 20
  SendMessage $0 ${WM_SETFONT} $ChatterFont 1
  SetCtlColors $0 3D5A7A FFFFFF
FunctionEnd

; Instfiles invokes its leave callback when installation ends, before Next.
Function ChatterInstalled
  IfAbort done
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterNextLabel"
  Call ChatterPrimaryButton
  done:
FunctionEnd

Function ChatterFinish
  nsDialogs::Create 1018
  Pop $ChatterPage
  StrCpy $ChatterStage 2
  Call ChatterPageLayout
  !insertmacro ChatterLabel 20 42 290 36 "✓" $ChatterBrandFont 23755B
  !insertmacro ChatterLabel 20 91 290 28 "$ChatterReady" $ChatterTitleFont 0F1D30
  !insertmacro ChatterLabel 20 124 290 20 "$ChatterComplete" $ChatterFont 3D5A7A
  ${NSD_CreateCheckbox} 20u 170u 290u 20u "$ChatterLaunchText"
  Pop $ChatterLaunch
  SetCtlColors $ChatterLaunch 0F1D30 FFFFFF
  SendMessage $ChatterLaunch ${WM_SETFONT} $ChatterFont 1
  ${NSD_SetState} $ChatterLaunch ${BST_CHECKED}
  !insertmacro ChatterLabel 20 205 290 36 "$INSTDIR" $ChatterFont 72869F
  GetDlgItem $0 $HWNDPARENT 1
  SendMessage $0 ${WM_SETTEXT} 0 "STR:$ChatterFinishLabel"
  !insertmacro ChatterHide 2
  Call ChatterPrimaryButton
  nsDialogs::Show
FunctionEnd

Function ChatterFinishLeave
  ${NSD_GetState} $ChatterLaunch $0
  ${If} $0 == ${BST_CHECKED}
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  ${EndIf}
FunctionEnd
!macroend
!else
!macro customHeader
  !insertmacro ChatterStartupFunctions "un."
!macroend
!macro customUnInstall
  ${IfNot} ${isUpdated}
    StrCpy $1 "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    !insertmacro UAC_AsUser_Call Function un.ChatterRemoveStartup ${UAC_SYNCREGISTERS}
  ${EndIf}
!macroend
!endif
