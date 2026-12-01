using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Launcher : Form
{
    private const string Loopback = "127.0.0.1";
    private static readonly Color Canvas = Color.FromArgb(7, 21, 33);
    private static readonly Color Surface = Color.FromArgb(20, 45, 68);
    private static readonly Color Muted = Color.FromArgb(171, 192, 210);
    private static readonly Color Red = Color.FromArgb(201, 24, 37);
    private static readonly Color ErrorTone = Color.FromArgb(255, 164, 170);
    private static readonly string VersionLabel = "v" + Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    private static readonly Choice[] Displays = {
        new Choice("Бегущая строка", "/display/captions"),
        new Choice("Номинации", "/display/nominees"),
        new Choice("Три шара", "/display/digits")
    };

    private readonly string data;
    private readonly Icon brandIcon;
    private readonly Bitmap brandMark;
    private readonly ComboBox addresses = SelectBox("IP-адрес");
    private readonly ComboBox displays = SelectBox("Дисплей");
    private readonly NumericUpDown port = new NumericUpDown {
        Minimum = 0, Maximum = 65535, AccessibleName = "Порт", Dock = DockStyle.Fill
    };
    private readonly TextBox displayUrl = new TextBox {
        ReadOnly = true, AccessibleName = "Адрес дисплея", Dock = DockStyle.Fill
    };
    private readonly Label status = new Label { ForeColor = Muted, Dock = DockStyle.Fill, AutoEllipsis = true };
    private readonly Button apply = Button("Запустить сервер", true);
    private readonly Button copy = Button("Копировать");
    private readonly Button open = Button("Открыть");
    private readonly Button browserPanel = Button("Открыть пульт в браузере");
    private readonly ToolStripMenuItem trayDisplay = new ToolStripMenuItem("Открыть дисплей");
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly NotifyIcon tray;
    private readonly System.Windows.Forms.Timer monitor = new System.Windows.Forms.Timer { Interval = 750 };
    private readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Canvas, Visible = false };
    private readonly TableLayoutPanel placeholder = new TableLayoutPanel {
        BackColor = Canvas, Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, Padding = new Padding(20)
    };
    private readonly Label panelMessage = new Label {
        Dock = DockStyle.Fill, ForeColor = Muted, TextAlign = ContentAlignment.MiddleCenter
    };

    private LocalServer server;
    private Task restart;
    private string localUrl;
    private string displayBase;
    private bool loaderConfigured;
    private bool closing;
    private bool exiting;
    private bool disposed;

    private sealed class Choice
    {
        public readonly string Name;
        public readonly string Value;
        public Choice(string name, string value) { Name = name; Value = value; }
        public override string ToString() { return Name; }
    }

    private sealed class Preferences
    {
        public string Address { get; set; }
        public int Port { get; set; }
        public Preferences() { Address = Loopback; Port = 8765; }
    }

    public Launcher(string data, int? preferredPort)
    {
        this.data = data;
        Text = Application.ProductName + " " + VersionLabel;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Vifm.Icon"))
            brandIcon = resource == null ? null : new Icon(resource, 48, 48);
        Icon = brandIcon ?? SystemIcons.Application;
        using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("Vifm.BrandMark.png"))
        {
            if (resource != null)
            {
                using (var image = Image.FromStream(resource))
                    brandMark = new Bitmap(image);
            }
        }
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;
        var area = Screen.PrimaryScreen.WorkingArea;
        ClientSize = new Size(Math.Min(1180, area.Width - 48), Math.Min(860, area.Height - 72));
        MinimumSize = new Size(770, 520);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Canvas;
        ForeColor = Color.White;

        Preferences saved = LoadPreferences();
        PopulateAddresses(saved.Address);
        port.Value = preferredPort ?? saved.Port;
        displays.Items.AddRange(Displays);
        displays.SelectedIndex = 0;
        Controls.Add(BuildWindow());

        apply.Click += delegate { BeginRestart(); };
        copy.Click += delegate { CopyDisplay(); };
        open.Click += delegate { OpenBrowser(displayUrl.Text); };
        browserPanel.Click += delegate { OpenBrowser(localUrl); };
        displays.SelectedIndexChanged += delegate { RefreshDisplay(); };
        menu.Items.Add("Показать окно", null, delegate { Reveal(); });
        trayDisplay.Click += delegate { OpenBrowser(displayUrl.Text); };
        menu.Items.Add(trayDisplay);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Завершить работу", null, delegate { ExitStudio(); });
        tray = new NotifyIcon { Text = Text, Icon = Icon, ContextMenuStrip = menu, Visible = true };
        tray.DoubleClick += delegate { Reveal(); };
        monitor.Tick += delegate
        {
            if (server == null || server.Running || closing) return;
            monitor.Stop();
            status.ForeColor = ErrorTone;
            status.Text = server.Error ?? "Сервер остановлен";
            apply.Text = "Запустить сервер";
            SetOffline("Запустите сервер, чтобы открыть пульт.");
        };
        SetOffline("Запускаем локальный пульт…");
        status.Text = "Запускаем локальный сервер…";
        Shown += delegate { BeginRestart(); };
    }

    private Control BuildWindow()
    {
        var layout = MakeTable(1, 2);
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));

        var header = MakeTable(1, 3);
        header.AutoSize = true;
        header.Padding = new Padding(18, 12, 18, 12);
        header.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        header.RowStyles.Add(new RowStyle(SizeType.Absolute, 44));
        header.RowStyles.Add(new RowStyle(SizeType.Absolute, 57));
        header.RowStyles.Add(new RowStyle(SizeType.Absolute, 52));
        layout.Controls.Add(header, 0, 0);

        var title = MakeTable(5, 1);
        title.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 46));
        title.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 194));
        title.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 63));
        title.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        title.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 112));
        title.Controls.Add(new PictureBox {
            Image = brandMark, SizeMode = PictureBoxSizeMode.Zoom,
            Dock = DockStyle.Fill, Margin = new Padding(0, 1, 8, 6)
        }, 0, 0);
        title.Controls.Add(new Label {
            Text = Application.ProductName, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft,
            Margin = Padding.Empty, Font = new Font(Font.FontFamily, 19, FontStyle.Bold)
        }, 1, 0);
        title.Controls.Add(new Label {
            Text = VersionLabel, Dock = DockStyle.Fill, Margin = Padding.Empty,
            ForeColor = Muted, TextAlign = ContentAlignment.MiddleLeft
        }, 2, 0);
        status.TextAlign = ContentAlignment.MiddleLeft;
        title.Controls.Add(status, 3, 0);
        var exit = Button("Выйти");
        exit.Click += delegate { ExitStudio(); };
        title.Controls.Add(exit, 4, 0);
        header.Controls.Add(title, 0, 0);

        var connection = MakeTable(3, 2);
        connection.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        connection.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 96));
        connection.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 184));
        connection.RowStyles.Add(new RowStyle(SizeType.Absolute, 21));
        connection.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        connection.Controls.Add(FieldLabel("IP-адрес дисплеев"), 0, 0);
        connection.Controls.Add(FieldLabel("Порт"), 1, 0);
        connection.Controls.Add(addresses, 0, 1);
        connection.Controls.Add(port, 1, 1);
        connection.Controls.Add(apply, 2, 1);
        header.Controls.Add(connection, 0, 1);

        var links = MakeTable(4, 2);
        links.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 182));
        links.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        links.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 112));
        links.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 99));
        links.RowStyles.Add(new RowStyle(SizeType.Absolute, 21));
        links.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        links.Controls.Add(FieldLabel("Дисплей"), 0, 0);
        links.Controls.Add(FieldLabel("Ссылка для браузера или OBS"), 1, 0);
        links.Controls.Add(displays, 0, 1);
        links.Controls.Add(displayUrl, 1, 1);
        links.Controls.Add(copy, 2, 1);
        links.Controls.Add(open, 3, 1);
        header.Controls.Add(links, 0, 2);

        var body = new Panel { Dock = DockStyle.Fill, Margin = Padding.Empty };
        placeholder.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        placeholder.RowStyles.Add(new RowStyle(SizeType.Percent, 38));
        placeholder.RowStyles.Add(new RowStyle(SizeType.Absolute, 45));
        placeholder.RowStyles.Add(new RowStyle(SizeType.Percent, 62));
        browserPanel.Anchor = AnchorStyles.Top;
        browserPanel.Width = 245;
        browserPanel.Height = 36;
        placeholder.Controls.Add(panelMessage, 0, 0);
        placeholder.Controls.Add(browserPanel, 0, 1);
        body.Controls.Add(web);
        body.Controls.Add(placeholder);
        layout.Controls.Add(body, 0, 1);
        return layout;
    }

    private static TableLayoutPanel MakeTable(int columns, int rows)
    {
        return new TableLayoutPanel {
            Dock = DockStyle.Fill, ColumnCount = columns, RowCount = rows, Margin = Padding.Empty
        };
    }

    private static Label FieldLabel(string title)
    {
        return new Label { Text = title, ForeColor = Muted, Dock = DockStyle.Fill, Margin = Padding.Empty };
    }

    private static ComboBox SelectBox(string title)
    {
        return new ComboBox {
            AccessibleName = title, Dock = DockStyle.Fill, DropDownStyle = ComboBoxStyle.DropDownList
        };
    }

    private static Button Button(string title, bool primary = false)
    {
        var button = new Button {
            Text = title, Dock = DockStyle.Fill, FlatStyle = FlatStyle.Flat,
            BackColor = primary ? Red : Surface, ForeColor = Color.White,
            Margin = new Padding(3, 2, 3, 4), Cursor = Cursors.Hand
        };
        button.FlatAppearance.BorderColor = Surface;
        return button;
    }

    private void PopulateAddresses(string selected)
    {
        addresses.Items.Add(new Choice("Этот компьютер · " + Loopback, Loopback));
        var known = new HashSet<string> { Loopback };
        try
        {
            foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (adapter.OperationalStatus != OperationalStatus.Up) continue;
                foreach (var entry in adapter.GetIPProperties().UnicastAddresses)
                {
                    IPAddress ip = entry.Address;
                    if (ip.AddressFamily != AddressFamily.InterNetwork || IPAddress.IsLoopback(ip)) continue;
                    string value = ip.ToString();
                    if (known.Add(value)) addresses.Items.Add(new Choice(adapter.Name + " · " + value, value));
                }
            }
        }
        catch (NetworkInformationException) { }
        addresses.SelectedIndex = 0;
        foreach (Choice address in addresses.Items)
        {
            if (address.Value == selected) { addresses.SelectedItem = address; break; }
        }
    }

    private string SettingsPath { get { return Path.Combine(data, "launcher.json"); } }

    private Preferences LoadPreferences()
    {
        try
        {
            if (File.Exists(SettingsPath))
            {
                var preferences = new JavaScriptSerializer().Deserialize<Preferences>(File.ReadAllText(SettingsPath));
                if (preferences != null && preferences.Port >= 0 && preferences.Port <= 65535) return preferences;
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        catch (ArgumentException) { }
        catch (InvalidOperationException) { }
        return new Preferences();
    }

    private void SavePreferences(string address, int selectedPort)
    {
        Directory.CreateDirectory(data);
        string temp = SettingsPath + ".tmp";
        try
        {
            File.WriteAllText(temp, new JavaScriptSerializer().Serialize(new Preferences {
                Address = address, Port = selectedPort
            }));
            if (File.Exists(SettingsPath)) File.Replace(temp, SettingsPath, null);
            else File.Move(temp, SettingsPath);
        }
        finally { File.Delete(temp); }
    }

    private void BeginRestart()
    {
        if (closing || (restart != null && !restart.IsCompleted)) return;
        restart = RestartAsync();
    }

    private async Task RestartAsync()
    {
        string address = ((Choice)addresses.SelectedItem).Value;
        int selectedPort = (int)port.Value;
        addresses.Enabled = port.Enabled = apply.Enabled = false;
        monitor.Stop();
        SetOffline("Запускаем локальный пульт…");
        status.ForeColor = Muted;
        status.Text = "Запускаем сервер…";
        try
        {
            var oldServer = server;
            server = null;
            if (oldServer != null) await Task.Run((Action)oldServer.Dispose);
            if (closing || IsDisposed) return;
            server = new LocalServer(selectedPort, data, address);
            string started = await Task.Run((Func<string>)server.Start);
            if (closing || IsDisposed) return;
            localUrl = started;
            var display = new UriBuilder(started) { Host = address };
            displayBase = display.Uri.GetLeftPart(UriPartial.Authority);
            status.Text = "Сервер работает · " + display.Port;
            if (selectedPort != 0 && display.Port != selectedPort) status.Text += " · выбран свободный порт";
            apply.Text = "Перезапустить сервер";
            RefreshDisplay();
            browserPanel.Enabled = true;
            monitor.Start();
            try { SavePreferences(address, selectedPort); }
            catch (IOException) { status.Text += " · настройки не сохранены"; }
            catch (UnauthorizedAccessException) { status.Text += " · настройки не сохранены"; }
            try
            {
                await InitializePanelAsync();
                if (closing || IsDisposed || localUrl != started) return;
                web.CoreWebView2.Navigate(started + "/");
                web.Visible = true;
                placeholder.Visible = false;
            }
            catch (Exception failure)
            {
                if (closing || IsDisposed || localUrl != started) return;
                SetPlaceholder(failure is WebView2RuntimeNotFoundException
                    ? "Для встроенного пульта нужен Microsoft Edge WebView2 Runtime."
                    : "Встроенный пульт недоступен. Откройте пульт в браузере.");
            }
        }
        catch (Exception failure)
        {
            if (closing || IsDisposed) return;
            status.ForeColor = ErrorTone;
            status.Text = failure.Message;
            apply.Text = "Запустить сервер";
            SetOffline("Сервер не запустился. Проверьте IP и порт и повторите запуск.");
        }
        finally
        {
            if (!closing && !IsDisposed) addresses.Enabled = port.Enabled = apply.Enabled = true;
        }
    }

    private async Task InitializePanelAsync()
    {
        if (web.CoreWebView2 != null) return;
        string storage = Path.Combine(data, "webview2");
        if (!loaderConfigured)
        {
            string folder = Path.Combine(storage, typeof(CoreWebView2Environment).Assembly.GetName().Version.ToString());
            Directory.CreateDirectory(folder);
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("WebView2Loader.dll"))
            using (var destination = File.Create(Path.Combine(folder, "WebView2Loader.dll")))
                source.CopyTo(destination);
            CoreWebView2Environment.SetLoaderDllFolderPath(folder);
            loaderConfigured = true;
        }
        var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(storage, "profile"));
        await web.EnsureCoreWebView2Async(environment);
        var controller = web.CoreWebView2;
        controller.Settings.AreDefaultContextMenusEnabled = false;
        controller.Settings.AreDevToolsEnabled = false;
        controller.NavigationStarting += delegate(object sender, CoreWebView2NavigationStartingEventArgs args)
        {
            Uri uri;
            if (args.Uri == "about:blank" || (IsLocal(args.Uri, out uri) && uri.AbsolutePath == "/")) return;
            args.Cancel = true;
            OpenDisplayLink(args.Uri);
        };
        controller.NewWindowRequested += delegate(object sender, CoreWebView2NewWindowRequestedEventArgs args)
        {
            args.Handled = true;
            OpenDisplayLink(args.Uri);
        };
    }

    private bool IsLocal(string text, out Uri uri)
    {
        return Uri.TryCreate(text, UriKind.Absolute, out uri) && localUrl != null &&
            uri.GetLeftPart(UriPartial.Authority) == localUrl;
    }

    private void OpenDisplayLink(string url)
    {
        Uri uri;
        if (displayBase != null && IsLocal(url, out uri) &&
            Array.Exists(Displays, display => display.Value == uri.AbsolutePath))
            OpenBrowser(displayBase + uri.PathAndQuery);
    }

    private void SetPlaceholder(string message)
    {
        web.Visible = false;
        panelMessage.Text = message;
        placeholder.Visible = true;
    }

    private void SetOffline(string message)
    {
        localUrl = null;
        displayBase = null;
        if (web.CoreWebView2 != null) web.CoreWebView2.Navigate("about:blank");
        browserPanel.Enabled = false;
        RefreshDisplay();
        SetPlaceholder(message);
    }

    private void RefreshDisplay()
    {
        var display = displays.SelectedItem as Choice;
        displayUrl.Text = displayBase == null || display == null ? "" : displayBase + display.Value;
        copy.Enabled = open.Enabled = trayDisplay.Enabled = displayUrl.TextLength != 0;
    }

    private void CopyDisplay()
    {
        if (displayUrl.TextLength == 0) return;
        try { Clipboard.SetText(displayUrl.Text); status.Text = "Ссылка на дисплей скопирована"; }
        catch (ExternalException) { status.Text = "Буфер обмена занят. Повторите копирование."; }
    }

    private void OpenBrowser(string url)
    {
        if (String.IsNullOrEmpty(url)) return;
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception error) { status.Text = "Не удалось открыть браузер. " + error.Message; }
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
        apply.Enabled = false;
        monitor.Stop();
        status.Text = "Останавливаем сервер…";
        SetOffline("Завершаем работу…");
        if (restart != null) await restart;
        var active = server;
        server = null;
        if (active != null) await Task.Run((Action)active.Dispose);
        exiting = true;
        Close();
    }

    protected override void OnFormClosing(FormClosingEventArgs args)
    {
        if (!exiting && args.CloseReason == CloseReason.UserClosing)
        {
            args.Cancel = true;
            if (!closing) Hide();
            return;
        }
        base.OnFormClosing(args);
    }

    protected override void Dispose(bool disposing)
    {
        if (!disposing || disposed)
        {
            base.Dispose(disposing);
            return;
        }
        disposed = true;
        monitor.Dispose();
        tray.Visible = false;
        tray.Dispose();
        menu.Dispose();
        if (server != null) server.Dispose();
        base.Dispose(disposing);
        if (brandMark != null) brandMark.Dispose();
        if (brandIcon != null) brandIcon.Dispose();
    }
}
