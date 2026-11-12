; Noor per-user uninstall cleanup.
; Settings and prayer-event history remain in the user's application-data folder.
!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Noor"
!macroend
