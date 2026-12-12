' Runs pc\backup.js without a window. The scheduled task from "node pc/backup.js --install" starts this file.
' The result is in backup.log in the backup folder, and under Raspberry Pi on the dashboard.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
' 0 = hidden, True = wait, so that the task knows if it failed and tries again
WScript.Quit sh.Run("node """ & here & "\backup.js"" --quiet", 0, True)
