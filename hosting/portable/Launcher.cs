using System;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.Net.Sockets;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace NebulaPortable
{
    internal static class Launcher
    {
        internal const int DefaultPort = 4186;
        internal const string Studio = "/?mode=analysis&tool=agent";
        [STAThread]
        private static int Main(string[] args)
        {
            bool headless = args.Length > 0;
            try
            {
                if (headless)
                {
                    if (args[0] != "--no-browser") throw new ArgumentException("Expected --no-browser.");
                    int port = DefaultPort;
                    Service service = null;
                    for (int i = 1; i < args.Length; i++)
                    {
                        if (args[i] == "--port" && i + 1 < args.Length)
                            port = Int32.Parse(args[++i], NumberStyles.None, CultureInfo.InvariantCulture);
                        else if (args[i] == "--allow-origin" && i + 1 < args.Length && service == null)
                            service = new Service(args[++i], null);
                        else if (args[i] == "--service" && i + 2 < args.Length && service == null)
                        {
                            string provider = args[++i];
                            service = new Service(args[++i], provider);
                        }
                        else throw new ArgumentException("Invalid launcher option.");
                    }
                    using (var server = new PortableSite().Start(port, service))
                    {
                        Console.WriteLine(server.Origin);
                        Console.Out.Flush();
                        Thread.Sleep(Timeout.Infinite);
                    }
                }
                else
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    using (var form = new LaunchForm()) Application.Run(form);
                }
                return 0;
            }
            catch (Exception e)
            {
                if (headless) Console.Error.WriteLine(e.Message);
                else MessageBox.Show(e.Message, "Unable to open Nebula", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return 1;
            }
        }
    }

    internal sealed class LaunchForm : Form
    {
        private readonly ComboBox provider = new ComboBox();
        private readonly TextBox endpoint = new TextBox();
        private readonly NumericUpDown port = new NumericUpDown();
        private readonly Label help = new Label(), status = new Label();
        private readonly Button open = new Button(), stop = new Button();
        private readonly Color accent = Color.FromArgb(251, 194, 103);
        private readonly Color ink = Color.FromArgb(13, 25, 44);
        private PortableSite site;
        private LoopbackServer server;

        public LaunchForm()
        {
            Text = "Start Nebula  /  Offline";
            Font = new Font("Segoe UI", 10F);
            ForeColor = Color.White;
            BackColor = ink;
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96F, 96F);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(556, 444);

            var title = new Label { Text = "Analysis Studio", Font = new Font("Segoe UI", 20F, FontStyle.Bold) };
            Put(title, 24, 18, 506, 43);
            Put(new Label { Text = "OFFLINE    /    THIS COMPUTER", ForeColor = accent }, 28, 66, 500, 24);
            Put(new Label { Text = "AI service", TabIndex = 0 }, 28, 108, 360, 23);
            provider.DropDownStyle = ComboBoxStyle.DropDownList;
            provider.Items.AddRange(new object[] { "Local defaults", "Ollama", "LM Studio", "vLLM",
                "OpenAI compatible", "A2A agent", "MCP relay" });
            Put(provider, 28, 134, 374, 30);
            Put(new Label { Text = "Studio port" }, 419, 108, 110, 23);
            port.Minimum = 1024; port.Maximum = 65535; port.Value = Launcher.DefaultPort;
            Put(port, 419, 134, 109, 30);
            Put(endpoint, 28, 178, 500, 30);
            Put(help, 28, 218, 500, 62);
            Put(status, 28, 284, 500, 76);
            ButtonStyle(open, "Open Studio", accent, ink);
            ButtonStyle(stop, "Stop hosting", Color.FromArgb(44, 63, 87), Color.White);
            Put(open, 28, 374, 262, 42);
            Put(stop, 302, 374, 226, 42);
            AcceptButton = open;
            open.Enabled = stop.Enabled = false;
            provider.SelectedIndexChanged += delegate {
                endpoint.Clear();
                LocalOptions();
            };
            provider.SelectedIndex = 0;
            status.Text = "Checking the files in this bundle…";
            open.Click += delegate { StartOrOpen(); };
            stop.Click += delegate { Stop(); };
            FormClosed += delegate { if (server != null) server.Dispose(); };
            Shown += async delegate {
                try
                {
                    site = await Task.Run(() => new PortableSite());
                    if (IsDisposed) return;
                    open.Enabled = true;
                    Ready();
                }
                catch (Exception e) { if (!IsDisposed) Problem(e.Message); }
            };
        }
        private void Put(Control control, int x, int y, int w, int h)
        {
            control.SetBounds(x, y, w, h);
            control.TabIndex = Controls.Count;
            Controls.Add(control);
        }
        private static void ButtonStyle(Button button, string text, Color bg, Color fg)
        {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderSize = 0;
            button.BackColor = bg;
            button.ForeColor = fg;
            button.Text = text;
            button.Cursor = Cursors.Hand;
        }
        private void LocalOptions()
        {
            endpoint.Visible = provider.SelectedIndex > 0;
            help.Top = endpoint.Visible ? endpoint.Bottom + 9 : provider.Bottom + 20;
            help.Text = endpoint.Visible
                ? "Enter a local or trusted private HTTPS service URL. " +
                  new[] { "", "Use the server root.", "Include /v1.", "Include /v1.", "Include /v1.", "Use the Agent Card URL.", "Include /mcp/ROOM." }[provider.SelectedIndex] +
                  " Enter any token only in Studio."
                : "Use a running Ollama, LM Studio or vLLM service on this computer. For a different port or LAN server, choose its type above.";
        }
        private void Ready()
        {
            status.ForeColor = Color.FromArgb(138, 221, 202);
            status.Text = "Ready. Choose a model and approve permissions in Connect AI. Close the panel to use Studio without AI.";
        }
        private void Problem(string message)
        {
            status.ForeColor = Color.FromArgb(255, 176, 158);
            status.Text = message;
        }
        private void StartOrOpen()
        {
            try
            {
                if (server == null)
                {
                    Service service = provider.SelectedIndex == 0 ? null :
                        new Service(endpoint.Text.Trim(), Service.Providers[provider.SelectedIndex - 1]);
                    server = site.Start((int)port.Value, service);
                    port.Enabled = provider.Enabled = endpoint.Enabled = false;
                    stop.Enabled = true;
                    open.Text = "Open Studio again";
                }
                status.ForeColor = Color.FromArgb(138, 221, 202);
                status.Text = server.Origin + "\r\nKeep this window open. Save, disconnect AI and close the Studio tab before stopping.";
                Process.Start(new ProcessStartInfo(server.Origin + Launcher.Studio) { UseShellExecute = true });
            }
            catch (SocketException) { Problem("This Studio port is unavailable. Choose another port. Browser storage belongs to the original port."); }
            catch (Exception e) { Problem(server == null ? e.Message : "Open " + server.Origin + Launcher.Studio + " in your browser."); }
        }
        private void Stop()
        {
            server.Dispose();
            server = null;
            stop.Enabled = false;
            port.Enabled = provider.Enabled = endpoint.Enabled = true;
            open.Text = "Open Studio";
            Ready();
        }
    }
}
