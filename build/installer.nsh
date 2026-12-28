; What the installer says in its own words, in the order the languages are offered. The rest comes translated with electron-builder.
LangString pickLanguage 1033 "Choose your language. Noctive TV will use it too."
LangString pickLanguage 3082 "Elige tu idioma. Noctive TV también lo usará."
LangString pickLanguage 1036 "Choisissez votre langue. Noctive TV l’utilisera aussi."
LangString pickLanguage 1046 "Escolha seu idioma. O Noctive TV também vai usá-lo."

; the name of its file in locales/
LangString languageCode 1033 "en"
LangString languageCode 3082 "es"
LangString languageCode 1036 "fr"
LangString languageCode 1046 "pt-BR"

LangString deleteData 1033 "Delete Android too, along with the apps you installed on the TV and their data?$\r$\n$\r$\nIf you choose No, they’ll still be here if you ever reinstall Noctive TV."
LangString deleteData 3082 "¿Borrar también Android, las apps que instalaste en la TV y sus datos?$\r$\n$\r$\nSi eliges No, quedan guardados por si vuelves a instalar Noctive TV."
LangString deleteData 1036 "Supprimer aussi Android, les applis installées sur la TV et leurs données ?$\r$\n$\r$\nSi vous choisissez Non, tout sera encore là si vous réinstallez Noctive TV."
LangString deleteData 1046 "Apagar também o Android, os apps que você instalou na TV e os dados deles?$\r$\n$\r$\nSe escolher Não, tudo continua guardado caso você reinstale o Noctive TV."

!macro customHeader
  ; each language by its own name; without this, NSIS names them "Español (Alfabetización Internacional)" and the like
  !define MUI_LANGDLL_ALLLANGUAGES
  !define /redef MUI_LANGDLL_LANGUAGES `"English" "1033" "Español" "3082" "Français" "1036" "Português (Brasil)" "1046"`
  !define MUI_LANGDLL_WINDOWTITLE "Noctive TV"
  !define MUI_LANGDLL_INFO "$(pickLanguage)"
!macroend

; Whoever installs with the window picked the language and accepted Google's license there (license_*.txt): the TV opens in that
; language and downloads Android right away, without asking again. The installer's folder is saved because Google's files may come
; right next to it (see components.js).
!macro customInstall
  ${ifNot} ${Silent}
  ${andIfNot} ${isUpdated}
    CreateDirectory "$LOCALAPPDATA\NoctiveTV"
    FileOpen $0 "$LOCALAPPDATA\NoctiveTV\language.txt" w
    FileWrite $0 "$(languageCode)"
    FileClose $0
    FileOpen $0 "$LOCALAPPDATA\NoctiveTV\license-accepted.txt" w
    FileWriteUTF16LE $0 "$EXEDIR"
    FileClose $0
  ${endIf}
  ; a copy of the installer that electron-builder keeps for its own updater, which this TV does not use (see updater.js)
  RMDir /r "$LOCALAPPDATA\noctive-tv-updater"
!macroend

; Uninstalling asks whether to delete Android too. electron-builder is in silent mode by now even if it was opened with a window, so
; this checks whether /S was really asked for: that is what a new installer uses to update, and nothing is touched then.
!macro customUnInstall
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${if} ${Errors}
    ${if} ${FileExists} "$PROFILE\.android\avd\MiSmartTV.ini"
      ; it was using Mi Smart TV's Android, with its apps and settings (see components.js): that is not this app's to delete
      RMDir /r "$LOCALAPPDATA\NoctiveTV"
    ${else}
      ; if the TV was open, Android is still on without a window; when it closes, Windows takes almost 1 s to let go of its files
      nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "$$tv = @(Get-NetTCPConnection -LocalPort 5580 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Get-Process -Id $$_.OwningProcess }) + @(Get-Process | Where-Object Path -like '$LOCALAPPDATA\NoctiveTV\*'); if ($$tv) { $$tv | Stop-Process -Force; Start-Sleep 3 }"`
      Pop $R0
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(deleteData)" IDNO keep
        RMDir /r "$LOCALAPPDATA\NoctiveTV"
        RMDir /r "$PROFILE\.android\avd\NoctiveTV.avd"
        Delete "$PROFILE\.android\avd\NoctiveTV.ini"
        RMDir /r "$APPDATA\noctive-tv"
      keep:
    ${endIf}
  ${endIf}
!macroend
