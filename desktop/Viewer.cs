using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Stellaris Tech Tree Viewer")]
[assembly: AssemblyDescription("Local Stellaris technology tree and mod unlock viewer")]
[assembly: AssemblyProduct("Stellaris Tech Tree Viewer")]
[assembly: AssemblyVersion("0.2.0.0")]
[assembly: AssemblyFileVersion("0.2.0.0")]

internal static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        string test = args.Length == 2 && args[0] == "--smoke-test" ? Path.GetFullPath(args[1]) : null;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new ViewerWindow(test));
    }
}

internal sealed class ViewerWindow : Form
{
    readonly WebView2 view = new WebView2();
    readonly Label loading = new Label();
    readonly string smokeReport;
    Process worker;

    internal ViewerWindow(string test)
    {
        smokeReport = test;
        Text = "群星科技树查看器 · Stellaris Tech Tree Viewer";
        Icon = System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new Size(760, 530);
        ClientSize = new Size(1350, 820);
        AutoScaleMode = AutoScaleMode.Dpi;
        StartPosition = FormStartPosition.CenterScreen;
        if (smokeReport != null)
        {
            StartPosition = FormStartPosition.Manual;
            Location = new Point(-24000, -24000);
            ShowInTaskbar = false;
            Opacity = 0;
        }
        BackColor = Color.FromArgb(9, 21, 34);
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = BackColor;
        loading.Text = "正在打开群星科技树查看器…";
        loading.TextAlign = ContentAlignment.MiddleCenter;
        loading.ForeColor = Color.FromArgb(216, 235, 244);
        loading.Dock = DockStyle.Fill;
        loading.Font = new Font("Segoe UI", 15f);
        Controls.Add(view);
        Controls.Add(loading);
        loading.BringToFront();
        Shown += Boot;
    }
    protected override bool ShowWithoutActivation { get { return smokeReport != null; } }

    async void Boot(object sender, EventArgs e)
    {
        try
        {
            if (smokeReport == null)
                CoreWebView2Environment.GetAvailableBrowserVersionString();
            var appDir = AppDomain.CurrentDomain.BaseDirectory;
            string bin = Path.Combine(appDir, "node.exe");
            if (!File.Exists(bin)) throw new Exception("未找到随程序提供的 node.exe。请保留整个程序文件夹。");
            var psi = new ProcessStartInfo(bin, "server.mjs");
            psi.WorkingDirectory = appDir;
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            worker = Process.Start(psi);
            worker.ErrorDataReceived += (s, info) => { };
            worker.BeginErrorReadLine();
            var line = worker.StandardOutput.ReadLineAsync();
            if (await Task.WhenAny(line, Task.Delay(12000)) != line) throw new Exception("本机数据服务启动超时。");
            Uri start;
            if (!Uri.TryCreate(await line, UriKind.Absolute, out start) || start.Host != "127.0.0.1" || start.Scheme != "http")
                throw new Exception("无法启动本机数据服务。");
            string host = start.GetLeftPart(UriPartial.Authority);
            string profile = smokeReport != null ? Path.Combine(Path.GetDirectoryName(smokeReport),"webview") :
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Stellaris Tech Tree Viewer", "WebView2");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(env);
            var core = view.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.NavigationStarting += (s, nav) => {
                Uri target;
                if (!Uri.TryCreate(nav.Uri, UriKind.Absolute, out target) ||
                    !String.Equals(target.GetLeftPart(UriPartial.Authority), host, StringComparison.OrdinalIgnoreCase)) nav.Cancel = true;
            };
            core.NewWindowRequested += (s, nav) => { nav.Handled = true; };
            core.PermissionRequested += (s, request) => { request.State = CoreWebView2PermissionState.Deny; };
            core.NavigationCompleted += async (s, nav) => {
                if (!nav.IsSuccess) { Fail("无法加载查看器页面。"); return; }
                loading.Hide();
                if (smokeReport != null) await SmokeTest(core);
            };
            core.Navigate(host + "/");
        }
        catch(Exception err) { if(!IsDisposed) Fail(err.Message); }
    }

    async Task SmokeTest(CoreWebView2 core)
    {
        try {
            string answer = "";
            for (int i=0; i<120; i++)
            {
                answer = await core.ExecuteScriptAsync(@"(() => {
const status=document.querySelector('#status'), details=document.querySelector('.unlock-card');
if (status?.classList.contains('error')) return 'ERROR: '+status.textContent;
if(!document.querySelector('#results [data-tech-id]') || !details) return 'waiting';
if(!document.querySelector('.st-card') || !document.querySelector('#source-files dl')) return 'waiting';
const summary=details.querySelector('summary'), badge=summary.querySelector('.badge'), cost=details.querySelector('.unlock-body');
if(!badge || details.open || getComputedStyle(cost).display!=='none')return 'ERROR: collapsed unlock';
summary.click();
const ok=details.open && getComputedStyle(cost).display!=='none' && !!document.querySelector('.st-card') &&
  !!document.querySelector('#source-files dl') && document.querySelector('#source-mode').value==='mods';
return ok ? 'PASS: '+status.textContent : 'ERROR: interactive controls (open='+details.open+', detail display='+getComputedStyle(cost).display+', mode='+document.querySelector('#source-mode').value+')'; })()");
                if (answer.Contains("PASS:")||answer.Contains("ERROR:")) break;
                await Task.Delay(400);
            }
            File.WriteAllText(smokeReport,answer,new UTF8Encoding(false));
        } catch(Exception err) { File.WriteAllText(smokeReport,"ERROR: "+err.Message); }
        Close();
    }

    void Fail(string error)
    {
        if (smokeReport != null) { File.WriteAllText(smokeReport,"ERROR: "+error); Close(); }
        else
        {
            loading.Text="无法打开查看器。请检查 Microsoft Edge WebView2 Runtime 是否已安装，并保留整个程序文件夹。\r\n\r\n"+error;
            loading.BringToFront();
        }
    }
    protected override void OnFormClosed(FormClosedEventArgs args)
    {
        if(worker!=null) {
            try { if(!worker.HasExited) worker.Kill(); } catch(InvalidOperationException) {} finally { worker.Dispose(); }
        }
        base.OnFormClosed(args);
    }
}
