; Called after electron-builder has declared its multi-user helpers.
!macroundef PAGE_INSTALL_MODE
!macro PAGE_INSTALL_MODE
  !insertmacro MUI_PAGE_INIT
  Var MultiUser.InstallModePage
  Var MultiUser.InstallModePage.Text
  Var MultiUser.InstallModePage.AllUsers
  Var MultiUser.InstallModePage.CurrentUser
  Var MultiUser.InstallModePage.ReturnValue
  !insertmacro FUNCTION_INSTALL_MODE_PAGE_FUNCTION ChatterStockPre ChatterStockLeave ""
  Page custom ChatterOptions ChatterOptionsLeave
!macroend
