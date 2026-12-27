' Starts the server in the background, without a window.
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node --no-warnings --env-file-if-exists=.env server.mjs >> server.log 2>&1", 0, False
