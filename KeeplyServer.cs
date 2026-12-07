using System;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

class KeeplyServer
{
    static string root;

    static void Main(string[] args)
    {
        root = Path.GetFullPath(args.Length > 0 ? args[0] : ".");
        int port = args.Length > 1 ? int.Parse(args[1]) : 4173;

        TcpListener listener = new TcpListener(IPAddress.Loopback, port);

        try
        {
            listener.Start();
        }
        catch (SocketException error)
        {
            Console.WriteLine("kaviii keep notes cannot start on port " + port + ": " + error.Message);
            Console.WriteLine("Another copy may already be running. Open http://localhost:" + port);
            Console.WriteLine("Press Enter to close this window.");
            Console.ReadLine();
            return;
        }

        Console.WriteLine();
        Console.WriteLine("  kaviii keep notes is running at http://localhost:" + port);
        Console.WriteLine("  Serving: " + root);
        Console.WriteLine();
        Console.WriteLine("  Keep this window open while you use the app.");
        Console.WriteLine("  Close this window to stop the server.");
        Console.WriteLine();

        while (true)
        {
            TcpClient client = listener.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(HandleClient, client);
        }
    }

    static void HandleClient(object state)
    {
        TcpClient client = (TcpClient)state;
        try
        {
            using (client)
            using (NetworkStream stream = client.GetStream())
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;

                byte[] buffer = new byte[16384];
                int length = 0;
                int headerEnd = -1;

                while (length < buffer.Length)
                {
                    int read = stream.Read(buffer, length, buffer.Length - length);
                    if (read <= 0) break;
                    length += read;
                    string text = Encoding.ASCII.GetString(buffer, 0, length);
                    headerEnd = text.IndexOf("\r\n\r\n", StringComparison.Ordinal);
                    if (headerEnd >= 0) break;
                }

                if (headerEnd < 0) return;

                string header = Encoding.ASCII.GetString(buffer, 0, headerEnd);
                string firstLine = header.Split(new[] { "\r\n" }, StringSplitOptions.None)[0];
                string[] parts = firstLine.Split(' ');

                if (parts.Length < 2) return;

                string method = parts[0].ToUpperInvariant();
                if (method != "GET" && method != "HEAD")
                {
                    WriteResponse(stream, 405, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method not allowed"), false);
                    return;
                }

                string urlPath = parts[1].Split('?')[0];
                try { urlPath = Uri.UnescapeDataString(urlPath); } catch { }
                if (urlPath == "/" || urlPath.Length == 0) urlPath = "/index.html";

                string filePath = Path.GetFullPath(Path.Combine(root, urlPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar)));

                if (!filePath.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                {
                    WriteResponse(stream, 403, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), method == "HEAD");
                    return;
                }

                if (!File.Exists(filePath))
                {
                    WriteResponse(stream, 404, "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), method == "HEAD");
                    return;
                }

                byte[] body = File.ReadAllBytes(filePath);
                WriteResponse(stream, 200, MimeType(filePath), body, method == "HEAD");
            }
        }
        catch (Exception error)
        {
            Console.WriteLine("Request failed: " + error.Message);
        }
    }

    static string MimeType(string path)
    {
        switch (Path.GetExtension(path).ToLowerInvariant())
        {
            case ".html": return "text/html; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".json": return "application/json; charset=utf-8";
            case ".svg": return "image/svg+xml";
            case ".png": return "image/png";
            case ".jpg":
            case ".jpeg": return "image/jpeg";
            case ".webp": return "image/webp";
            case ".ico": return "image/x-icon";
            default: return "application/octet-stream";
        }
    }

    static void WriteResponse(NetworkStream stream, int status, string contentType, byte[] body, bool headOnly)
    {
        string statusText;
        switch (status)
        {
            case 200: statusText = "OK"; break;
            case 403: statusText = "Forbidden"; break;
            case 405: statusText = "Method Not Allowed"; break;
            default: statusText = "Not Found"; break;
        }

        string header = "HTTP/1.1 " + status + " " + statusText + "\r\n"
            + "Content-Type: " + contentType + "\r\n"
            + "Content-Length: " + body.Length + "\r\n"
            + "Cache-Control: no-store\r\n"
            + "Connection: close\r\n\r\n";

        byte[] headerBytes = Encoding.ASCII.GetBytes(header);
        stream.Write(headerBytes, 0, headerBytes.Length);

        if (!headOnly)
        {
            stream.Write(body, 0, body.Length);
        }

        stream.Flush();
    }
}
