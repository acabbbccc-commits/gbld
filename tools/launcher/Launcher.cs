using System;
using System.Diagnostics;
using System.IO;

internal static class Launcher
{
    [STAThread]
    private static int Main()
    {
        var baseDirectory = AppDomain.CurrentDomain.BaseDirectory;
        var electron = Path.Combine(baseDirectory, "win-unpacked", "Aerial-Assault.exe");
        if (!File.Exists(electron)) electron = Path.Combine(baseDirectory, "Aerial-Assault.exe");
        if (!File.Exists(electron)) return 2;

        var info = new ProcessStartInfo
        {
            FileName = electron,
            WorkingDirectory = Path.GetDirectoryName(electron),
            UseShellExecute = false,
            Arguments = "--no-sandbox --disable-gpu"
        };
        return Process.Start(info) == null ? 1 : 0;
    }
}
