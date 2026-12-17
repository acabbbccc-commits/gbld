using System.Diagnostics;

var directory = AppContext.BaseDirectory;
var electron = Path.Combine(directory, "win-unpacked", "Aerial-Assault.exe");
if (!File.Exists(electron))
{
    electron = Path.Combine(directory, "Aerial-Assault.exe");
}

if (!File.Exists(electron))
{
    Console.Error.WriteLine($"Aerial-Assault.exe was not found: {electron}");
    return 2;
}

var process = Process.Start(new ProcessStartInfo
{
    FileName = electron,
    WorkingDirectory = Path.GetDirectoryName(electron)!,
    UseShellExecute = false,
    Arguments = "--no-sandbox --disable-gpu"
});

return process is null ? 1 : 0;
