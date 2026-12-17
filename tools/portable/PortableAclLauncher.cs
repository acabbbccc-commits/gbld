using System;
using System.Diagnostics;
using System.IO;

internal static class PortableAclLauncher
{
    private static int Main()
    {
        var directory = AppDomain.CurrentDomain.BaseDirectory;
        var electron = Path.Combine(directory, "Aerial-Assault-core.exe");
        if (!File.Exists(electron))
        {
            return 2;
        }

        GrantPackageAccess(directory, "*S-1-15-2-1:(OI)(CI)(RX)");
        GrantPackageAccess(directory, "*S-1-15-2-2:(OI)(CI)(RX)");

        var process = Process.Start(new ProcessStartInfo
        {
            FileName = electron,
            WorkingDirectory = directory,
            UseShellExecute = false,
            CreateNoWindow = true,
            Arguments = "--no-sandbox --disable-gpu"
        });

        if (process == null)
        {
            return 1;
        }

        process.WaitForExit();
        return process.ExitCode;
    }

    private static void GrantPackageAccess(string directory, string grant)
    {
        try
        {
            using (var process = Process.Start(new ProcessStartInfo
            {
                FileName = "icacls.exe",
                WorkingDirectory = directory,
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                Arguments = Quote(directory) + " /grant \"" + grant + "\" /T /C /Q"
            }))
            {
                if (process != null)
                {
                    process.WaitForExit();
                }
            }
        }
        catch
        {
            // The Electron process is started with the known fallback flags below.
        }
    }

    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }
}
