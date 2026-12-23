using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace NebulaPortable
{
    // One read-only request per connection. Only the verified manifest supplies disk paths.
    internal sealed class LoopbackServer : IDisposable
    {
        const int MaxClients = 32;
        const int HeaderTimeoutMs = 5000;
        readonly Socket listener;
        readonly HashSet<Socket> clients = new HashSet<Socket>();
        readonly Dictionary<string, string> files;
        readonly Dictionary<string, byte[]> overrides;
        readonly Dictionary<string, string> headers;
        readonly string authority;
        bool stopped;

        public string Origin { get; private set; }

        public LoopbackServer(int port, IDictionary<string, string> files,
            IDictionary<string, byte[]> overrides, IDictionary<string, string> headers)
        {
            this.files = new Dictionary<string, string>(files, StringComparer.Ordinal);
            this.overrides = new Dictionary<string, byte[]>(overrides, StringComparer.Ordinal);
            this.headers = new Dictionary<string, string>(headers, StringComparer.Ordinal);
            foreach (string name in new[] { "document", "worker", "sandbox" })
                if (String.IsNullOrWhiteSpace(this.headers[name]) || Regex.IsMatch(this.headers[name], @"[^ -~]"))
                    throw new InvalidDataException("Invalid content security policy.");

            listener = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
            try
            {
                listener.ExclusiveAddressUse = true;
                listener.Bind(new IPEndPoint(IPAddress.Loopback, port));
                listener.Listen(MaxClients);
                authority = listener.LocalEndPoint.ToString();
                Origin = "http://" + authority;
                new Thread(Accept) { IsBackground = true }.Start();
            }
            catch
            {
                listener.Close();
                throw;
            }
        }

        public void Dispose()
        {
            lock (clients)
            {
                if (stopped) return;
                stopped = true;
                listener.Close();
                foreach (Socket client in clients) client.Close();
            }
        }

        void Accept()
        {
            while (true)
            {
                Socket client;
                try { client = listener.Accept(); }
                catch (ObjectDisposedException) { return; }
                catch (SocketException)
                {
                    lock (clients) if (stopped) return;
                    Thread.Sleep(100);
                    continue;
                }
                lock (clients)
                {
                    if (stopped || clients.Count >= MaxClients)
                    {
                        client.Close();
                        continue;
                    }
                    clients.Add(client);
                    ThreadPool.QueueUserWorkItem(Serve, client);
                }
            }
        }

        // Bound total header time as well as size, including for fragmented requests.
        static string[] ReadHeaders(NetworkStream stream)
        {
            byte[] buffer = new byte[16384];
            Stopwatch clock = Stopwatch.StartNew();
            int used = 0;
            while (used < buffer.Length)
            {
                int remaining = HeaderTimeoutMs - (int)clock.ElapsedMilliseconds;
                if (remaining <= 0) return null;
                stream.ReadTimeout = remaining;
                int n = stream.Read(buffer, used, buffer.Length - used);
                if (n == 0) return null;
                for (int i = used; i < used + n; i++)
                {
                    if (buffer[i] > 126) return null;
                    if (i >= 3 && buffer[i-3] == 13 && buffer[i-2] == 10 &&
                        buffer[i-1] == 13 && buffer[i] == 10)
                    {
                        if (i + 1 != used + n) return null;
                        return Encoding.ASCII.GetString(buffer, 0, i-3)
                            .Split(new[] { "\r\n" }, StringSplitOptions.None);
                    }
                }
                used += n;
            }
            return null;
        }

        string Parse(string[] lines, out string path, out bool head)
        {
            const string bad = "400 Bad Request";
            path = null;
            head = false;
            if (lines == null || lines.Length > 101) return bad;
            string[] request = lines[0].Split(' ');
            if (request.Length != 3 || (request[2] != "HTTP/1.0" && request[2] != "HTTP/1.1")) return bad;
            head = request[0] == "HEAD";
            if (!head && request[0] != "GET") return "405 Method Not Allowed";
            if (!Regex.IsMatch(request[1], @"\A/[a-zA-Z0-9_./-]*(?:\?[!-~]*)?\z") || request[1].Contains("#")) return bad;
            path = request[1].Split('?')[0];
            if (path.Contains("..") || path.Contains("//")) return bad;

            var fields = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 1; i < lines.Length; i++)
            {
                int colon = lines[i].IndexOf(':');
                if (colon <= 0) return bad;
                string key = lines[i].Substring(0, colon);
                string value = lines[i].Substring(colon + 1).Trim(' ', '\t');
                if (!Regex.IsMatch(key, @"\A[a-zA-Z0-9!#$%&'*+.^_`|~-]+\z") ||
                    Regex.IsMatch(value, @"[^\t -~]") || fields.ContainsKey(key)) return bad;
                fields.Add(key, value);
            }
            string host, origin, site, length;
            if (fields.ContainsKey("Transfer-Encoding") || fields.ContainsKey("Upgrade") ||
                fields.ContainsKey("Expect") || (fields.TryGetValue("Content-Length", out length) && length != "0") ||
                !fields.TryGetValue("Host", out host)) return bad;
            // Browsers omit the default port from serialized origins and Host.
            bool defaultPort = authority == "127.0.0.1:80";
            if (host != authority && !(defaultPort && host == "127.0.0.1")) return "403 Forbidden";
            if (fields.TryGetValue("Origin", out origin) && origin != Origin &&
                !(defaultPort && origin == "http://127.0.0.1")) return "403 Forbidden";
            if (fields.TryGetValue("Sec-Fetch-Site", out site) && site != "same-origin" && site != "none")
                return "403 Forbidden";
            return null;
        }

        static string ContentType(string path)
        {
            if (path == "/inspect" || path == "/science-python-frame") return "text/html";
            switch (Path.GetExtension(path))
            {
                case ".js": case ".mjs": return "text/javascript";
                case ".css": return "text/css";
                case ".html": return "text/html";
                case ".json": return "application/json";
                case ".wasm": return "application/wasm";
                case ".woff2": return "font/woff2";
                case ".jpg": return "image/jpeg";
                case ".png": return "image/png";
                case ".glb": return "model/gltf-binary";
                case ".gz": return "application/gzip";
                case ".svg": return "image/svg+xml";
                default: return "application/octet-stream";
            }
        }

        Stream Open(string path)
        {
            string file;
            byte[] bytes;
            if (!files.TryGetValue(path, out file)) return null;
            if (overrides.TryGetValue(path, out bytes)) return new MemoryStream(bytes, false);
            try { return File.OpenRead(file); }
            catch (IOException) { return null; }
            catch (UnauthorizedAccessException) { return null; }
        }

        static void Write(NetworkStream stream, string header)
        {
            byte[] bytes = Encoding.ASCII.GetBytes(header + "Connection: close\r\n\r\n");
            stream.Write(bytes, 0, bytes.Length);
        }

        void Serve(object state)
        {
            Socket client = (Socket)state;
            try
            {
                using (var stream = new NetworkStream(client))
                {
                    stream.WriteTimeout = 10000;
                    string path;
                    bool head;
                    string error = Parse(ReadHeaders(stream), out path, out head);
                    if (path == "/") path = "/index.html";
                    if (path == "/inspect" && files.ContainsKey("/inspect.html")) path = "/inspect.html";
                    if (path == "/science-python-frame" && files.ContainsKey(path + ".html")) path += ".html";
                    using (Stream body = error == null ? Open(path) : null)
                    {
                        if (body == null)
                        {
                            Write(stream, "HTTP/1.1 " + (error ?? "404 Not Found") + "\r\n" +
                                (error == "405 Method Not Allowed" ? "Allow: GET, HEAD\r\n" : "") +
                                "Content-Length: 0\r\n");
                            client.Shutdown(SocketShutdown.Send);
                            return;
                        }
                        string type = ContentType(path);
                        string policy = path == "/extension-worker.mjs" || path == "/inspection-worker.mjs"
                            ? "sandbox" : type == "text/javascript" ? "worker" : "document";
                        Write(stream, "HTTP/1.1 200 OK\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) +
                            "\r\nContent-Type: " + type + "\r\nContent-Security-Policy: " + headers[policy] +
                            "\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
                            "X-DNS-Prefetch-Control: off\r\nReferrer-Policy: no-referrer\r\n" +
                            "Permissions-Policy: geolocation=(), camera=(), microphone=()\r\n" +
                            "Cross-Origin-Resource-Policy: same-origin\r\n");
                        if (!head) body.CopyTo(stream, 65536);
                    }
                }
            }
            // Disconnect, timeout, local I/O failure, or shutdown during a request.
            catch (IOException) { }
            catch (SocketException) { }
            catch (ObjectDisposedException) { }
            finally
            {
                client.Close();
                lock (clients) clients.Remove(client);
            }
        }
    }
}
