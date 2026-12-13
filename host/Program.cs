// 9XEK PDF Studio - Windows host.
// Shows the web app (embedded in this exe) in a WebView2 window and gives it what a browser
// page cannot have: real Open / Save dialogs, saving back to the same file, system fonts,
// and opening a PDF passed on the command line ("Open with").
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.Json;
using System.Web;
using System.Windows;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Microsoft.Win32;

namespace PdfStudio;

public static class Program
{
    [STAThread]
    public static int Main(string[] args)
    {
        var app = new Application { ShutdownMode = ShutdownMode.OnMainWindowClose };
        var win = new MainWindow(args);
        app.Run(win);
        return win.ExitCode;
    }
}

public sealed class MainWindow : Window
{
    const string Origin = "https://pdfstudio.9xek.example";     // never leaves this computer: requests are answered below
    const string AppTitle = "9XEK PDF Studio";

    readonly WebView2 _web = new();
    readonly Dictionary<string, string> _resources = new(StringComparer.OrdinalIgnoreCase);   // "web/js/core.js" -> resource name
    readonly HashSet<string> _granted = new(StringComparer.OrdinalIgnoreCase);               // files the user picked
    readonly List<string> _startFiles = new();
    readonly Dictionary<string, string> _fonts = new(StringComparer.OrdinalIgnoreCase);       // display name -> file path
    readonly string? _devDir, _shotPath, _testScript, _outPath;
    readonly int _waitMs = 2500;
    readonly bool _devTools, _hidden;
    bool _closingConfirmed;
    public int ExitCode;

    public MainWindow(string[] args)
    {
        for (int i = 0; i < args.Length; i++)
        {
            string a = args[i];
            string? next() => i + 1 < args.Length ? args[++i] : null;
            if (a == "--dev") _devDir = next();
            else if (a == "--shot") _shotPath = next();
            else if (a == "--test-script") _testScript = next();
            else if (a == "--out") _outPath = next();
            else if (a == "--wait") int.TryParse(next(), out _waitMs);
            else if (a == "--devtools") _devTools = true;
            else if (a == "--hidden") _hidden = true;
            else if (!a.StartsWith("--") && File.Exists(a)) { var full = Path.GetFullPath(a); _startFiles.Add(full); _granted.Add(full); }
        }

        Title = AppTitle;
        Width = 1360; Height = 880; MinWidth = 760; MinHeight = 520;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        Background = new SolidColorBrush(Color.FromRgb(0x15, 0x16, 0x1a));
        if (_hidden) { ShowInTaskbar = false; WindowStartupLocation = WindowStartupLocation.Manual; Left = -20000; Top = -20000; ShowActivated = false; }
        _web.DefaultBackgroundColor = System.Drawing.Color.FromArgb(0x15, 0x16, 0x1a);
        Content = _web;

        var asm = Assembly.GetExecutingAssembly();
        foreach (var name in asm.GetManifestResourceNames())
            if (name.StartsWith("web/", StringComparison.Ordinal)) _resources[name.Replace('\\', '/')] = name;

        Loaded += async (_, _) => { try { await StartAsync(); } catch (Exception ex) { Fail(ex); } };
        Closing += OnClosing;
    }

    void Fail(Exception ex)
    {
        string msg = ex is WebView2RuntimeNotFoundException
            ? "This app needs the Microsoft Edge WebView2 Runtime, which is part of Windows 11 and most Windows 10 PCs.\n\nInstall it from Microsoft (search for \"WebView2 Runtime\") and start the app again."
            : "The app could not start.\n\n" + ex.Message;
        if (_testScript != null || _shotPath != null) { try { if (_outPath != null) File.WriteAllText(_outPath, "HOST ERROR: " + ex); } catch { } ExitCode = 2; }
        else MessageBox.Show(this, msg, AppTitle, MessageBoxButton.OK, MessageBoxImage.Error);
        _closingConfirmed = true;
        Close();
    }

    async Task StartAsync()
    {
        string data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "9XEK", "PDFStudio", "WebView2");
        Directory.CreateDirectory(data);
        var env = await CoreWebView2Environment.CreateAsync(null, data, new CoreWebView2EnvironmentOptions());
        await _web.EnsureCoreWebView2Async(env);
        var core = _web.CoreWebView2;

        var s = core.Settings;
        s.AreDefaultContextMenusEnabled = false;
        s.AreDevToolsEnabled = _devTools;
        s.IsStatusBarEnabled = false;
        s.AreBrowserAcceleratorKeysEnabled = _devTools;
        s.IsZoomControlEnabled = false;
        s.IsPasswordAutosaveEnabled = false;
        s.IsGeneralAutofillEnabled = false;
        s.IsSwipeNavigationEnabled = false;

        core.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All);
        core.WebResourceRequested += (_, e) => OnRequest(env, e);

        // links to the outside world open in the user's own browser, never inside the app
        core.NewWindowRequested += (_, e) => { e.Handled = true; OpenExternal(e.Uri); };
        core.NavigationStarting += (_, e) =>
        {
            if (!e.Uri.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase)) { e.Cancel = true; OpenExternal(e.Uri); }
        };
        core.DocumentTitleChanged += (_, _) => { if (!string.IsNullOrWhiteSpace(core.DocumentTitle)) Title = core.DocumentTitle; };
        core.ProcessFailed += (_, e) =>
        {
            if (_outPath != null) { try { File.WriteAllText(_outPath, "HOST ERROR: browser process failed: " + e.ProcessFailedKind); } catch { } }
        };

        if (_shotPath != null || _testScript != null) core.NavigationCompleted += async (_, _) => { try { await RunAutomationAsync(); } catch (Exception ex) { Fail(ex); } };
        core.Navigate(Origin + "/index.html");
        if (_devTools) core.OpenDevToolsWindow();
    }

    static void OpenExternal(string uri)
    {
        if (!Uri.TryCreate(uri, UriKind.Absolute, out var u)) return;
        if (u.Scheme != Uri.UriSchemeHttp && u.Scheme != Uri.UriSchemeHttps && u.Scheme != Uri.UriSchemeMailto) return;
        try { Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true }); } catch { }
    }

    // ---------- requests from the page ----------

    void OnRequest(CoreWebView2Environment env, CoreWebView2WebResourceRequestedEventArgs e)
    {
        Uri uri;
        try { uri = new Uri(e.Request.Uri); } catch { return; }
        string path = Uri.UnescapeDataString(uri.AbsolutePath);
        if (path.StartsWith("/__host/", StringComparison.Ordinal))
        {
            var deferral = e.GetDeferral();
            // answered after this event returns, so dialogs can be shown safely
            Dispatcher.BeginInvoke(new Action(() =>
            {
                try { e.Response = HostApi(env, path.Substring(8), HttpUtility.ParseQueryString(uri.Query), e.Request); }
                catch (Exception ex) { e.Response = Text(env, 500, ex.Message); }
                finally { deferral.Complete(); }
            }));
            return;
        }
        if (path == "/" || path.Length == 0) path = "/index.html";
        Stream? body = OpenWebFile(path);
        if (body == null) { e.Response = Text(env, 404, "Not found: " + path); return; }
        e.Response = env.CreateWebResourceResponse(body, 200, "OK", Headers(Mime(path), body.CanSeek ? body.Length : -1));
    }

    Stream? OpenWebFile(string path)
    {
        string rel = path.TrimStart('/');
        if (rel.Contains("..")) return null;
        if (_devDir != null)
        {
            string file = Path.GetFullPath(Path.Combine(_devDir, rel.Replace('/', Path.DirectorySeparatorChar)));
            if (!file.StartsWith(Path.GetFullPath(_devDir), StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) return null;
            return new MemoryStream(File.ReadAllBytes(file));
        }
        if (!_resources.TryGetValue("web/" + rel, out var name)) return null;
        var src = Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
        if (src == null) return null;
        // copied so the response owns a plain in-memory stream
        var ms = new MemoryStream(src.CanSeek ? (int)src.Length : 0);
        src.CopyTo(ms); src.Dispose();
        ms.Position = 0;
        return ms;
    }

    static string Mime(string path) => Path.GetExtension(path).ToLowerInvariant() switch
    {
        ".html" => "text/html; charset=utf-8",
        ".js" or ".mjs" => "text/javascript; charset=utf-8",
        ".css" => "text/css; charset=utf-8",
        ".json" or ".map" => "application/json",
        ".wasm" => "application/wasm",
        ".svg" => "image/svg+xml",
        ".png" => "image/png",
        ".pdf" => "application/pdf",
        ".gz" => "application/gzip",
        ".txt" or ".md" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    };

    static string Headers(string mime, long length) =>
        "Content-Type: " + mime + "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff" + (length >= 0 ? "\r\nContent-Length: " + length : "");

    static CoreWebView2WebResourceResponse Text(CoreWebView2Environment env, int code, string text) =>
        env.CreateWebResourceResponse(new MemoryStream(Encoding.UTF8.GetBytes(text)), code, code == 200 ? "OK" : "Error", Headers("text/plain; charset=utf-8", -1));

    static CoreWebView2WebResourceResponse Json(CoreWebView2Environment env, object value) =>
        env.CreateWebResourceResponse(new MemoryStream(JsonSerializer.SerializeToUtf8Bytes(value)), 200, "OK", Headers("application/json", -1));

    CoreWebView2WebResourceResponse HostApi(CoreWebView2Environment env, string call, System.Collections.Specialized.NameValueCollection q, CoreWebView2WebResourceRequest req)
    {
        switch (call)
        {
            case "info":
                return Json(env, new { app = AppTitle, version = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0", files = _startFiles });

            case "open-dialog":
            {
                string accept = q["accept"] ?? "";
                var dlg = new OpenFileDialog { Multiselect = q["multiple"] == "1", CheckFileExists = true, Filter = FilterFor(accept) };
                var files = new List<object>();
                if (dlg.ShowDialog(this) == true)
                    foreach (var f in dlg.FileNames) { _granted.Add(f); files.Add(new { name = Path.GetFileName(f), path = f, size = new FileInfo(f).Length }); }
                return Json(env, new { files });
            }

            case "save-dialog":
            {
                string name = q["name"] ?? "document.pdf";
                string ext = (q["ext"] ?? Path.GetExtension(name).TrimStart('.')).ToLowerInvariant();
                var dlg = new SaveFileDialog { FileName = Path.GetFileName(name), OverwritePrompt = true, AddExtension = true, DefaultExt = ext, Filter = SaveFilter(ext) };
                string? picked = dlg.ShowDialog(this) == true ? dlg.FileName : null;
                if (picked != null) _granted.Add(picked);
                return Json(env, new { path = picked });
            }

            case "read":
            {
                string p = q["path"] ?? "";
                if (!_granted.Contains(p)) return Text(env, 403, "This file was not opened by the user");
                var bytes = File.ReadAllBytes(p);
                return env.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK", Headers("application/octet-stream", bytes.Length));
            }

            case "write":
            {
                string p = q["path"] ?? "";
                if (!_granted.Contains(p)) return Text(env, 403, "The user did not choose this file for saving");
                if (req.Content == null) return Text(env, 400, "Nothing to write");
                // write next to the target first, then swap, so a failed save never destroys the old file
                string tmp = p + ".9xek-saving";
                using (var fs = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None)) req.Content.CopyTo(fs);
                File.Move(tmp, p, true);
                return Json(env, new { ok = true, size = new FileInfo(p).Length });
            }

            case "title":
                return Json(env, new { ok = true });

            case "fonts":
                LoadFonts();
                return Json(env, new { fonts = _fonts.Keys.OrderBy(k => k).Select(k => new { name = k, file = k }).ToArray() });

            case "font":
            {
                LoadFonts();
                if (!_fonts.TryGetValue(q["file"] ?? "", out var file) || !File.Exists(file)) return Text(env, 404, "Font not found");
                var bytes = File.ReadAllBytes(file);
                return env.CreateWebResourceResponse(new MemoryStream(bytes), 200, "OK", Headers("font/ttf", bytes.Length));
            }
        }
        return Text(env, 404, "Unknown request");
    }

    static string FilterFor(string accept)
    {
        accept = accept.ToLowerInvariant();
        bool pdf = accept.Contains("pdf"), img = accept.Contains("image"), font = accept.Contains(".ttf"), txt = accept.Contains(".txt"), id = accept.Contains(".pfx");
        var parts = new List<string>();
        if (pdf && (img || txt)) parts.Add("PDFs, images and text|*.pdf;*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.txt");
        if (pdf) parts.Add("PDF documents|*.pdf");
        if (img) parts.Add("Images|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp;*.svg");
        if (font) parts.Add("Fonts|*.ttf;*.otf");
        if (id) parts.Add("Digital ID files|*.pfx;*.p12");
        if (txt) parts.Add("Text files|*.txt");
        parts.Add("All files|*.*");
        return string.Join("|", parts);
    }

    static string SaveFilter(string ext) => ext switch
    {
        "pdf" => "PDF document|*.pdf",
        "png" => "PNG image|*.png",
        "jpg" or "jpeg" => "JPEG image|*.jpg",
        "zip" => "ZIP archive|*.zip",
        "docx" => "Word document|*.docx",
        "xlsx" => "Excel workbook|*.xlsx",
        "txt" => "Text file|*.txt",
        "html" => "Web page|*.html",
        "json" => "JSON file|*.json",
        "pfx" => "Digital ID file|*.pfx",
        "cer" => "Certificate|*.cer",
        _ => "All files|*.*",
    };

    void LoadFonts()
    {
        if (_fonts.Count > 0) return;
        void scan(RegistryKey root, string baseDir)
        {
            using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts");
            if (key == null) return;
            foreach (var name in key.GetValueNames())
            {
                if (key.GetValue(name) is not string file) continue;
                string ext = Path.GetExtension(file).ToLowerInvariant();
                if (ext != ".ttf" && ext != ".otf") continue;          // single-font files only
                string full = Path.IsPathRooted(file) ? file : Path.Combine(baseDir, file);
                if (!File.Exists(full)) continue;
                string label = name.Replace(" (TrueType)", "").Replace(" (OpenType)", "").Trim();
                _fonts.TryAdd(label, full);
            }
        }
        try { scan(Registry.LocalMachine, Environment.GetFolderPath(Environment.SpecialFolder.Fonts)); } catch { }
        try { scan(Registry.CurrentUser, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Microsoft", "Windows", "Fonts")); } catch { }
    }

    // ---------- closing ----------

    async void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_closingConfirmed || _web.CoreWebView2 == null) return;
        e.Cancel = true;
        bool canClose = true;
        try { canClose = (await _web.CoreWebView2.ExecuteScriptAsync("window.PS && PS.ui && PS.ui.canClose ? PS.ui.canClose() : true")) != "false"; } catch { }
        if (!canClose && MessageBox.Show(this, "This document has changes that are not saved.\n\nClose and lose them?", AppTitle, MessageBoxButton.YesNo, MessageBoxImage.Warning, MessageBoxResult.No) != MessageBoxResult.Yes) return;
        _closingConfirmed = true;
        Close();
    }

    // ---------- test hooks (not used in normal runs) ----------
    //   --shot file.png      save a picture of the window content, then exit
    //   --test-script f.js   run the script; it must set window.__hostTestResult (a string) when done
    //   --out result.txt     where that string is written
    //   --dev folder         serve the web files from a folder instead of the copy inside the exe
    //   --hidden             keep the window off-screen
    bool _automationStarted;
    async Task RunAutomationAsync()
    {
        if (_automationStarted) return;
        _automationStarted = true;
        var core = _web.CoreWebView2;
        await Task.Delay(_waitMs);
        if (_testScript != null)
        {
            await core.ExecuteScriptAsync("window.__hostTestResult = null;\n" + File.ReadAllText(_testScript));
            string result = "TIMEOUT";
            for (int i = 0; i < 600; i++)
            {
                await Task.Delay(500);
                string r = await core.ExecuteScriptAsync("window.__hostTestResult");
                if (r != "null" && r != "undefined") { result = JsonSerializer.Deserialize<string>(r) ?? ""; break; }
            }
            if (_outPath != null) File.WriteAllText(_outPath, result);
        }
        if (_shotPath != null)
        {
            using var fs = File.Create(_shotPath);
            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, fs);
        }
        _closingConfirmed = true;
        Close();
    }
}
