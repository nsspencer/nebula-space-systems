using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace NebulaPortable
{
    // A personal launcher is tied to exactly one personal build. It cannot be
    // pointed at a different site or asked to relax a managed installation.
    internal sealed class PortableSite
    {
        private readonly Dictionary<string, string> files = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly string headersJson;
        private readonly string settingsJson;

        public PortableSite()
        {
            string root = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "site");
            CheckEntry(root);
            string manifest = Path.Combine(root, "SHA256SUMS");
            CheckEntry(manifest);
            using (var sha = SHA256.Create())
            using (var embedded = Assembly.GetExecutingAssembly().GetManifestResourceStream("PersonalIndex"))
            using (var index = File.OpenRead(manifest))
            {
                if (!sha.ComputeHash(index).SequenceEqual(sha.ComputeHash(embedded)))
                    throw new InvalidDataException("This launcher belongs to a different bundle. Extract the complete ZIP together.");
                embedded.Position = 0;
                using (var reader = new StreamReader(embedded, Encoding.UTF8))
                {
                    // Work from the embedded list, never from directory contents.
                    string line;
                    var checkedDirs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    while ((line = reader.ReadLine()) != null)
                    {
                        string key = line.Substring(66);
                        string path = Path.Combine(root, key.Replace('/', Path.DirectorySeparatorChar));
                        for (string dir = Path.GetDirectoryName(path); dir != root && checkedDirs.Add(dir); dir = Path.GetDirectoryName(dir))
                            CheckEntry(dir);
                        CheckEntry(path);
                        using (var file = File.OpenRead(path))
                        {
                            string hash = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
                            if (hash != line.Substring(0, 64))
                                throw new InvalidDataException("Incomplete or changed file: " + key + ". Extract a fresh copy.");
                        }
                        if (key.StartsWith("www/", StringComparison.Ordinal) && key != "www/_headers")
                            files.Add(key.Substring(3), path);
                    }
                }
            }
            headersJson = File.ReadAllText(Path.Combine(root, "headers.json"));
            const string prefix = "export const agentSettings=";
            string script = File.ReadAllText(files["/agent-settings.mjs"]).TrimEnd();
            if (!script.StartsWith(prefix, StringComparison.Ordinal) || !script.EndsWith(";", StringComparison.Ordinal))
                throw new InvalidDataException("Unrecognized launcher settings.");
            settingsJson = script.Substring(prefix.Length, script.Length - prefix.Length - 1);
        }

        private static void CheckEntry(string path)
        {
            if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
                throw new InvalidDataException("Extract the bundle into a regular folder without links.");
        }

        public LoopbackServer Start(int port, Service service)
        {
            var json = new JavaScriptSerializer();
            var headers = json.Deserialize<Dictionary<string, string>>(headersJson);
            var settings = (Dictionary<string, object>)json.DeserializeObject(settingsJson);
            var origins = ((object[])settings["allowedOrigins"]).Cast<string>().ToList();
            if (service != null)
            {
                if (!origins.Contains(service.Origin))
                {
                    origins.Add(service.Origin);
                    // Match policies() in disconnected.mjs. Only the document can
                    // call AI. Workers and untrusted extension code stay isolated.
                    headers["document"] += " " + service.Origin + " ws" + service.Origin.Substring(4);
                }
                if (service.Provider != null)
                    settings["serviceUrls"] = new Dictionary<string, string> { { service.Provider, service.Url } };
            }
            settings["allowedOrigins"] = origins;
            settings["personalLauncher"] = true;
            var overrides = new Dictionary<string, byte[]> {
                { "/agent-settings.mjs", Encoding.UTF8.GetBytes("export const agentSettings=" + json.Serialize(settings) + ";\n") },
                { "/offline-policy.mjs", Encoding.UTF8.GetBytes("export const expected=" + json.Serialize(headers) + ";\n") }
            };
            return new LoopbackServer(port, files, overrides, headers);
        }
    }

    internal sealed class Service
    {
        public readonly string Origin, Provider, Url;
        private const string Label = @"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
        private static readonly Regex InternalHost = new Regex(@"\A(?:" + Label + @"\.)+(?:internal|lan|local|home\.arpa)\z");
        private static readonly Regex Endpoint = new Regex(
            @"\A(https?)://([a-z0-9.-]{1,253})(?::([0-9]{1,5}))?((?:/[a-z0-9._~-]+)*/?)\z",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        public static readonly string[] Providers = { "ollama", "lmstudio", "vllm", "openai", "a2a", "relay" };

        private static bool PrivateIPv4(string host)
        {
            string[] parts = host.Split('.');
            byte[] ip = new byte[4];
            if (parts.Length != 4) return false;
            for (int i = 0; i < 4; i++)
                if ((parts[i].Length > 1 && parts[i][0] == '0') ||
                    !Byte.TryParse(parts[i], NumberStyles.None, CultureInfo.InvariantCulture, out ip[i])) return false;
            return ip[0] == 10 || (ip[0] == 172 && ip[1] >= 16 && ip[1] <= 31) ||
                (ip[0] == 192 && ip[1] == 168);
        }

        public Service(string raw, string provider)
        {
            if (provider != null && !Providers.Contains(provider)) throw new ArgumentException("Unknown service type.");
            Match match = Endpoint.Match(raw.Length <= 1024 ? raw : "");
            string path = match.Groups[4].Value;
            if (!match.Success || path.Split('/').Any(s => s == "." || s == "..") ||
                (provider == null && path.Length > 0 && path != "/"))
                throw new ArgumentException("Enter a service URL without credentials, query or fragment. Enter any token in Studio only.");
            string scheme = match.Groups[1].Value.ToLowerInvariant();
            string host = match.Groups[2].Value.ToLowerInvariant();
            if (host != "localhost" && host != "127.0.0.1" &&
                !(scheme == "https" && (InternalHost.IsMatch(host) || PrivateIPv4(host))))
                throw new ArgumentException("Use localhost, 127.0.0.1 or a trusted HTTPS server on a private IP or .internal, .lan, .local or .home.arpa domain.");
            int defaultPort = scheme == "https" ? 443 : 80;
            int port = match.Groups[3].Success ? Int32.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture) : defaultPort;
            if (port < 1 || port > 65535) throw new ArgumentException("The service port must be between 1 and 65535.");
            Origin = scheme + "://" + host + (port == defaultPort ? "" : ":" + port.ToString(CultureInfo.InvariantCulture));
            Provider = provider;
            Url = Origin + path;
        }
    }
}
