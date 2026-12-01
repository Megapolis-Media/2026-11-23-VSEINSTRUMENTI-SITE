using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("ВИ.FM Студия")]
[assembly: AssemblyDescription("Локальная панель и окна эфира ВИ.FM")]
[assembly: AssemblyProduct("ВИ.FM Студия")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        bool headless = Array.IndexOf(args, "--headless") >= 0;
        try
        {
            if (headless)
            {
                var utf8 = new UTF8Encoding(false);
                Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true });
                Console.SetError(new StreamWriter(Console.OpenStandardError(), utf8) { AutoFlush = true });
            }
            int? preferredPort = null;
            foreach (string arg in args)
            {
                if (arg == "--headless") continue;
                int port;
                if (!arg.StartsWith("--port=", StringComparison.Ordinal) ||
                    !Int32.TryParse(arg.Substring(7), out port) || port < 0 || port > 65535)
                    throw new ArgumentException("Поддерживаются параметры --headless и --port=0…65535.");
                preferredPort = port;
            }

            string folder = Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location);
            string configuredData = Environment.GetEnvironmentVariable("VIFM_DATA_DIR");
            string data = Path.GetFullPath(String.IsNullOrWhiteSpace(configuredData)
                ? Path.Combine(folder, "VI-FM-Studio-data") : configuredData);
            string key;
            using (var sha = SHA256.Create())
                key = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(data.ToUpperInvariant())));

            using (var reveal = new EventWaitHandle(false, EventResetMode.AutoReset, @"Local\VifmShow-" + key))
            using (var mutex = new Mutex(false, @"Local\VifmHost-" + key))
            {
                bool acquired;
                try { acquired = mutex.WaitOne(0); }
                catch (AbandonedMutexException) { acquired = true; }
                if (!acquired)
                {
                    if (headless) return 2;
                    reveal.Set();
                    return 0;
                }

                try
                {
                    if (headless)
                    {
                        using (var server = new LocalServer(preferredPort ?? 8765, data, "127.0.0.1"))
                        {
                            Console.WriteLine("READY " + server.Start());
                            Console.Out.Flush();
                            return server.WaitHeadless();
                        }
                    }
                    AppDomain.CurrentDomain.AssemblyResolve += LoadWebViewAssembly;
                    RunLauncher(data, preferredPort, reveal);
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }
        catch (Exception error)
        {
            if (headless) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, "ВИ.FM Студия", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static Assembly LoadWebViewAssembly(object sender, ResolveEventArgs args)
    {
        string name = new AssemblyName(args.Name).Name;
        if (name != "Microsoft.Web.WebView2.Core" && name != "Microsoft.Web.WebView2.WinForms") return null;
        using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream(name + ".dll"))
        using (var bytes = new MemoryStream())
        {
            if (source == null) return null;
            source.CopyTo(bytes);
            return Assembly.Load(bytes.ToArray());
        }
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void RunLauncher(string data, int? preferredPort, EventWaitHandle reveal)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new Launcher(data, preferredPort))
        {
            var handle = form.Handle;
            var wait = ThreadPool.RegisterWaitForSingleObject(reveal,
                delegate { form.RevealFromOtherInstance(); }, null, -1, false);
            try { Application.Run(form); }
            finally { wait.Unregister(null); }
        }
    }
}

internal sealed class LocalServer : IDisposable
{
    private const string RuntimePrefix = "Vifm-runtime-";
    private readonly int port;
    private readonly string data;
    private readonly string displayHost;
    private readonly object lifecycle = new object();
    private Process child;
    private SafeFileHandle job;
    private string runtimeBase;
    private string runtime;
    private volatile string error;
    public string Error { get { return error; } }
    public bool Running
    {
        get
        {
            try { return child != null && !child.HasExited; }
            catch (InvalidOperationException) { return false; }
        }
    }

    public LocalServer(int port, string data, string displayHost)
    {
        this.port = port;
        this.data = data;
        this.displayHost = displayHost;
    }

    public string Start()
    {
        lock (lifecycle)
        {
            try
            {
                string temp = Path.GetFullPath(Path.GetTempPath());
                try { ExtractRuntime(temp); }
                catch (Exception failure)
                {
                    if (!(failure is IOException) && !(failure is UnauthorizedAccessException)) throw;
                    if (temp.TrimEnd(Path.DirectorySeparatorChar).Equals(
                        data.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase)) throw;
                    CleanupRuntime();
                    ExtractRuntime(data);
                }

                var info = new ProcessStartInfo(Path.Combine(runtime, "python.exe"),
                    "-B -u -X utf8 server.py --parent-pipe --port " + port + " --display-host " + displayHost)
                {
                    WorkingDirectory = runtime,
                    CreateNoWindow = true,
                    UseShellExecute = false,
                    RedirectStandardInput = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8,
                    StandardErrorEncoding = Encoding.UTF8
                };
                info.EnvironmentVariables["VIFM_DATA_DIR"] = data;
                child = Process.Start(info);
                job = WindowsJob.Attach(child);
                child.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs line)
                {
                    if (!String.IsNullOrWhiteSpace(line.Data)) error = line.Data;
                };
                child.BeginErrorReadLine();
                var stdout = child.StandardOutput;
                var ready = Task.Run(() => stdout.ReadLine());
                if (!ready.Wait(TimeSpan.FromSeconds(20)))
                    throw new InvalidOperationException("Локальный сервер не ответил при запуске.");
                string announcement = ready.Result;
                if (announcement == null || !announcement.StartsWith("READY http://127.0.0.1:", StringComparison.Ordinal))
                {
                    if (child.WaitForExit(1000)) child.WaitForExit();
                    throw new InvalidOperationException(error ?? "Не удалось запустить локальный сервер.");
                }
                Task.Run(delegate
                {
                    try { while (stdout.ReadLine() != null) { } }
                    catch (IOException) { }
                    catch (ObjectDisposedException) { }
                });
                return announcement.Substring("READY ".Length);
            }
            catch
            {
                Dispose();
                throw;
            }
        }
    }

    private void ExtractRuntime(string folder)
    {
        runtimeBase = Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar);
        runtime = Path.Combine(Path.GetFullPath(folder), RuntimePrefix + Guid.NewGuid().ToString("N"));
        using (var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Vifm.Runtime"))
        using (var zip = new ZipArchive(payload, ZipArchiveMode.Read))
            zip.ExtractToDirectory(runtime);
    }

    private void CleanupRuntime()
    {
        if (runtime != null && Directory.Exists(runtime))
        {
            var target = new DirectoryInfo(Path.GetFullPath(runtime));
            if (target.Parent.FullName.TrimEnd(Path.DirectorySeparatorChar).Equals(runtimeBase, StringComparison.OrdinalIgnoreCase)
                && target.Name.StartsWith(RuntimePrefix, StringComparison.Ordinal)
                && (target.Attributes & FileAttributes.ReparsePoint) == 0)
            {
                try { target.Delete(true); }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }
        runtime = null;
    }

    public int WaitHeadless()
    {
        var process = child;
        var stop = Task.Run(delegate
        {
            string line;
            do { line = Console.ReadLine(); }
            while (line != null && !String.Equals(line.Trim(), "stop", StringComparison.Ordinal));
            SignalStop(process);
        });
        process.WaitForExit();
        return process.ExitCode;
    }

    private static void SignalStop(Process process)
    {
        try
        {
            process.StandardInput.WriteLine("stop");
            process.StandardInput.Flush();
            process.StandardInput.Close();
        }
        catch (IOException) { }
        catch (InvalidOperationException) { }
    }

    public void Dispose()
    {
        lock (lifecycle)
        {
            if (child != null)
            {
                try
                {
                    if (!child.HasExited)
                    {
                        SignalStop(child);
                        if (!child.WaitForExit(7000))
                        {
                            try { child.Kill(); } catch (InvalidOperationException) { }
                            child.WaitForExit(2000);
                        }
                    }
                }
                finally
                {
                    if (job != null) { job.Dispose(); job = null; }
                    child.Dispose();
                    child = null;
                }
            }

            CleanupRuntime();
        }
    }
}

internal static class WindowsJob
{
    [StructLayout(LayoutKind.Sequential)]
    private struct Limits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint ActiveProcesses;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ExtendedLimits
    {
        public Limits Basic;
        public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    public static SafeFileHandle Attach(Process process)
    {
        const int ExtendedLimitInformation = 9;
        const uint KillOnJobClose = 0x2000;
        var handle = CreateJobObject(IntPtr.Zero, null);
        var limits = new ExtendedLimits { Basic = new Limits { Flags = KillOnJobClose } };
        if (!handle.IsInvalid &&
            SetInformationJobObject(handle, ExtendedLimitInformation, ref limits, Marshal.SizeOf(typeof(ExtendedLimits))) &&
            AssignProcessToJobObject(handle, process.Handle))
            return handle;
        handle.Dispose();
        return null;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll")]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int information, ref ExtendedLimits limits, int length);

    [DllImport("kernel32.dll")]
    private static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);
}
