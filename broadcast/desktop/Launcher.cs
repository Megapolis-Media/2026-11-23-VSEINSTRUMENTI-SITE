using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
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
[assembly: AssemblyVersion("1.0.0.0")]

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
            int port = 8765;
            foreach (string arg in args)
            {
                if (arg == "--headless") continue;
                if (!arg.StartsWith("--port=", StringComparison.Ordinal) ||
                    !Int32.TryParse(arg.Substring(7), out port) || port < 0 || port > 65535)
                    throw new ArgumentException("Поддерживаются параметры --headless и --port=0…65535.");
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
                    using (var server = new LocalServer(port, data))
                    {
                        if (headless)
                        {
                            Console.WriteLine("READY " + server.Start());
                            Console.Out.Flush();
                            return server.WaitHeadless();
                        }

                        Application.EnableVisualStyles();
                        Application.SetCompatibleTextRenderingDefault(false);
                        using (var form = new Launcher(server))
                        {
                            var handle = form.Handle;
                            var wait = ThreadPool.RegisterWaitForSingleObject(reveal,
                                delegate { form.RevealFromOtherInstance(); }, null, -1, false);
                            try { Application.Run(form); }
                            finally { wait.Unregister(null); }
                        }
                    }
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
}

internal sealed class Launcher : Form
{
    private static readonly Color Canvas = Color.FromArgb(10, 25, 39);
    private static readonly Color Surface = Color.FromArgb(24, 49, 69);
    private static readonly Color Muted = Color.FromArgb(177, 200, 217);
    private static readonly Color Red = Color.FromArgb(212, 26, 34);

    private readonly LocalServer server;
    private readonly NotifyIcon tray;
    private readonly ContextMenuStrip menu;
    private readonly System.Windows.Forms.Timer monitor;
    private readonly Label status;
    private readonly Label address;
    private readonly Button admin;
    private readonly Button[] outputs;
    private readonly ToolStripMenuItem trayAdmin;
    private Task startup;
    private string baseUrl;
    private bool closing;
    private bool exiting;

    public Launcher(LocalServer server)
    {
        this.server = server;
        Text = "ВИ.FM Студия";
        Icon = SystemIcons.Application;
        Font = new Font("Segoe UI", 10);
        ClientSize = new Size(432, 330);
        MinimumSize = new Size(420, 345);
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        BackColor = Canvas;
        ForeColor = Color.White;

        var layout = new TableLayoutPanel
        {
            Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(22, 16, 22, 14),
            GrowStyle = TableLayoutPanelGrowStyle.AddRows
        };
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        Controls.Add(layout);

        AddRow(layout, new Label
        {
            Text = "ВИ.FM Студия", Dock = DockStyle.Fill,
            Font = new Font(Font.FontFamily, 23, FontStyle.Bold)
        }, 42);
        status = new Label { Text = "Запускаем локальный сервер…", Dock = DockStyle.Fill, ForeColor = Muted, AutoEllipsis = true };
        AddRow(layout, status, 26);
        address = new Label { Dock = DockStyle.Fill, ForeColor = Muted, AutoEllipsis = true };
        AddRow(layout, address, 25);
        admin = MakeButton("Открыть панель управления", delegate { OpenPage("/"); }, true);
        AddRow(layout, admin, 52);

        var displayRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 3, Margin = Padding.Empty };
        for (int i = 0; i < 3; i++)
            displayRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F / 3F));
        outputs = new[] {
            MakeButton("Субтитры", delegate { OpenPage("/display/captions"); }),
            MakeButton("Номинации", delegate { OpenPage("/display/nominees"); }),
            MakeButton("Цифры", delegate { OpenPage("/display/digits"); })
        };
        for (int i = 0; i < outputs.Length; i++)
            displayRow.Controls.Add(outputs[i], i, 0);
        AddRow(layout, displayRow, 48);

        var footer = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.RightToLeft };
        var exit = MakeButton("Завершить работу", ExitStudio);
        exit.Dock = DockStyle.None;
        exit.AutoSize = true;
        exit.Height = 36;
        footer.Controls.Add(exit);
        AddRow(layout, footer, 48);

        menu = new ContextMenuStrip();
        menu.Items.Add("Показать окно", null, delegate { Reveal(); });
        trayAdmin = (ToolStripMenuItem)menu.Items.Add("Открыть панель управления", null, delegate { OpenPage("/"); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Завершить работу", null, delegate { ExitStudio(); });
        tray = new NotifyIcon { Text = Text, Icon = Icon, ContextMenuStrip = menu, Visible = true };
        tray.DoubleClick += delegate { Reveal(); };

        monitor = new System.Windows.Forms.Timer { Interval = 750 };
        monitor.Tick += delegate
        {
            if (!server.Running && !closing)
            {
                monitor.Stop();
                SetOffline(server.Error ?? "Сервер остановился. Откройте приложение снова.");
            }
        };
        SetLinksEnabled(false);
        Shown += delegate { startup = StartAsync(); };
        FormClosing += delegate(object sender, FormClosingEventArgs args)
        {
            if (!exiting && args.CloseReason == CloseReason.UserClosing)
            {
                args.Cancel = true;
                if (!closing) Hide();
            }
        };
    }

    private static void AddRow(TableLayoutPanel layout, Control control, int height)
    {
        layout.RowStyles.Add(new RowStyle(SizeType.Absolute, height));
        layout.Controls.Add(control, 0, layout.RowStyles.Count - 1);
    }

    private static Button MakeButton(string title, Action action, bool primary = false)
    {
        var button = new Button
        {
            Text = title, Dock = DockStyle.Fill, FlatStyle = FlatStyle.Flat,
            BackColor = primary ? Red : Surface, ForeColor = Color.White,
            Margin = new Padding(0, 3, 5, 6), Cursor = Cursors.Hand
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += delegate { action(); };
        return button;
    }

    private async Task StartAsync()
    {
        try
        {
            string url = await Task.Run((Func<string>)server.Start);
            if (closing || IsDisposed) return;
            baseUrl = url;
            status.Text = "Сервер готов";
            address.Text = baseUrl;
            SetLinksEnabled(true);
            monitor.Start();
        }
        catch (Exception error)
        {
            if (!closing && !IsDisposed) SetOffline(error.Message);
        }
    }

    private void SetLinksEnabled(bool enabled)
    {
        admin.Enabled = enabled;
        trayAdmin.Enabled = enabled;
        foreach (var button in outputs) button.Enabled = enabled;
    }

    private void SetOffline(string message)
    {
        baseUrl = null;
        address.Text = "";
        status.Text = message;
        SetLinksEnabled(false);
    }

    private void OpenPage(string route)
    {
        if (baseUrl == null) return;
        try { Process.Start(new ProcessStartInfo(baseUrl + route) { UseShellExecute = true }); }
        catch (Exception error) { MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    private void Reveal()
    {
        if (closing || IsDisposed) return;
        Show();
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
    }

    public void RevealFromOtherInstance()
    {
        try { BeginInvoke((Action)Reveal); }
        catch (InvalidOperationException) { }
    }

    private async void ExitStudio()
    {
        if (closing) return;
        closing = true;
        monitor.Stop();
        SetOffline("Останавливаем сервер…");
        if (startup != null) await startup;
        await Task.Run((Action)server.Dispose);
        exiting = true;
        Close();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            monitor.Dispose();
            tray.Visible = false;
            tray.Dispose();
            menu.Dispose();
        }
        base.Dispose(disposing);
    }
}

internal sealed class LocalServer : IDisposable
{
    private const string RuntimePrefix = "Vifm-runtime-";
    private readonly int port;
    private readonly string data;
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

    public LocalServer(int port, string data)
    {
        this.port = port;
        this.data = data;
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
                    "-B -u -X utf8 server.py --parent-pipe --port " + port)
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
