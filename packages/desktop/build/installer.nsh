; What electron-builder does by itself ends each process that is called Loft.exe. So is the server that somebody has on
; their own computer, and so is Loft Link, with the work of agents in it: Windows takes loft.exe for the same name. So
; only what runs from the folder of the app counts here. Both the installer and the uninstaller have this.

; The exit code if the app stays open, and nothing was changed: ERROR_SHARING_VIOLATION. With 2 the template says that the
; version before could not be removed.
!define APP_IS_OPEN 32

; A program that runs can't be opened to write. 0 if the app is closed.
!macro lookForApp RESULT
  StrCpy ${RESULT} 0
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ClearErrors
    FileOpen $R9 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
    ${if} ${Errors}
      StrCpy ${RESULT} 1
    ${else}
      FileClose $R9
    ${endIf}
    ClearErrors
  ${endIf}
!macroend

; For at most so many seconds.
!macro waitForApp SECONDS RESULT
  StrCpy $R8 0
  ${do}
    !insertmacro lookForApp ${RESULT}
    ${if} ${RESULT} == 0
    ${orIf} $R8 >= ${SECONDS}
      ${exitDo}
    ${endIf}
    IntOp $R8 $R8 + 1
    Sleep 1000
  ${loop}
!macroend

!macro customCheckAppRunning
  !insertmacro lookForApp $R7
  ${if} $R7 != 0
    ${if} ${isUpdated}
      ; It ends by itself. If somebody has opened it again meanwhile, it is theirs, and the version that is there stays.
      !insertmacro waitForApp 30 $R7
      ${if} $R7 != 0
        SetErrorLevel ${APP_IS_OPEN}
        Quit
      ${endIf}
    ${else}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK +2
      Quit
      DetailPrint "$(appClosing)"
      ; By the environment, as the path may have a quotation mark in it.
      System::Call 'kernel32::SetEnvironmentVariable(t "LOFT_APP", t "$INSTDIR\${APP_EXECUTABLE_FILENAME}")'
      ; The installer has 32 bits, and a PowerShell of 32 bits can't say where a program of 64 is.
      nsExec::Exec `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$all = @(Get-Process | Where-Object Path -eq $$env:LOFT_APP); $$all | ForEach-Object { [void]$$_.CloseMainWindow() }; $$all | Wait-Process -Timeout 5 -ErrorAction SilentlyContinue; $$all | Stop-Process -Force -ErrorAction SilentlyContinue"`
      Pop $R7
      ${do}
        !insertmacro waitForApp 5 $R7
        ${if} $R7 == 0
          ${exitDo}
        ${endIf}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY +3
        SetErrorLevel ${APP_IS_OPEN}
        Quit
      ${loop}
    ${endIf}
  ${endIf}
!macroend
