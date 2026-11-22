// Kinect Bridge: a tiny WebSocket server (RFC 6455, text frames only) on a plain TcpListener,
// so it needs no admin rights or URL reservations. Listens on 127.0.0.1 unless --remote.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace KinectBridge
{
    public class Client
    {
        public TcpClient Tcp;
        public NetworkStream Stream;
        public volatile bool WantsPreview;
        public volatile bool Alive = true;
        public readonly object WriteLock = new object();
    }

    public class Server
    {
        readonly int port;
        readonly bool remote;
        readonly Func<string> hello;
        readonly Action<Client, string> onCommand;
        readonly List<Client> clients = new List<Client>();

        public Server(int port, bool remote, Func<string> hello, Action<Client, string> onCommand)
        {
            this.port = port; this.remote = remote; this.hello = hello; this.onCommand = onCommand;
        }

        public int ClientCount { get { lock (clients) return clients.Count; } }

        public bool AnyWantsPreview
        {
            get { lock (clients) { foreach (Client c in clients) if (c.WantsPreview) return true; } return false; }
        }

        public void Start()
        {
            TcpListener listener = new TcpListener(remote ? IPAddress.Any : IPAddress.Loopback, port);
            listener.Start();
            Thread t = new Thread(delegate()
            {
                while (true)
                {
                    try
                    {
                        TcpClient tcp = listener.AcceptTcpClient();
                        Thread ct = new Thread(delegate() { Serve(tcp); });
                        ct.IsBackground = true;
                        ct.Start();
                    }
                    catch (Exception ex) { Console.WriteLine("Server: " + ex.Message); Thread.Sleep(500); }
                }
            });
            t.IsBackground = true;
            t.Start();
        }

        void Serve(TcpClient tcp)
        {
            Client c = new Client { Tcp = tcp };
            try
            {
                tcp.NoDelay = true;
                c.Stream = tcp.GetStream();
                c.Stream.WriteTimeout = 500;   // a stuck client must not hold up the frames for the others
                if (!Handshake(c.Stream)) { tcp.Close(); return; }
                lock (clients) clients.Add(c);
                Console.WriteLine("Verbonden: " + tcp.Client.RemoteEndPoint);
                Send(c, hello());
                ReadLoop(c);
            }
            catch (Exception) { }
            finally
            {
                c.Alive = false;
                lock (clients) clients.Remove(c);
                try { tcp.Close(); } catch (Exception) { }
                Console.WriteLine("Verbinding gesloten");
            }
        }

        static bool Handshake(NetworkStream s)
        {
            // read the HTTP upgrade request up to the empty line
            StringBuilder req = new StringBuilder();
            byte[] one = new byte[1];
            while (!req.ToString().EndsWith("\r\n\r\n"))
            {
                if (s.Read(one, 0, 1) <= 0 || req.Length > 8192) return false;
                req.Append((char)one[0]);
            }
            string key = null;
            foreach (string line in req.ToString().Split(new[] { "\r\n" }, StringSplitOptions.RemoveEmptyEntries))
                if (line.StartsWith("Sec-WebSocket-Key:", StringComparison.OrdinalIgnoreCase)) key = line.Substring(18).Trim();
            if (key == null) return false;
            string accept;
            using (SHA1 sha = SHA1.Create())
                accept = Convert.ToBase64String(sha.ComputeHash(Encoding.ASCII.GetBytes(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
            byte[] resp = Encoding.ASCII.GetBytes("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
            s.Write(resp, 0, resp.Length);
            return true;
        }

        // incoming frames from the browser are masked; we only need text (commands), ping and close
        void ReadLoop(Client c)
        {
            NetworkStream s = c.Stream;
            while (c.Alive)
            {
                byte[] head = ReadExactly(s, 2);
                if (head == null) return;
                int opcode = head[0] & 0x0F;
                bool masked = (head[1] & 0x80) != 0;
                long len = head[1] & 0x7F;
                if (len == 126) { byte[] l = ReadExactly(s, 2); if (l == null) return; len = (l[0] << 8) | l[1]; }
                else if (len == 127) { byte[] l = ReadExactly(s, 8); if (l == null) return; len = 0; for (int i = 0; i < 8; i++) len = (len << 8) | l[i]; }
                if (len > 1 << 20) return;
                byte[] mask = masked ? ReadExactly(s, 4) : null;
                byte[] data = ReadExactly(s, (int)len);
                if (data == null || (masked && mask == null)) return;
                if (masked) for (int i = 0; i < data.Length; i++) data[i] ^= mask[i % 4];
                if (opcode == 8) return;                                     // close
                if (opcode == 9) { WriteFrame(c, 0xA, data); continue; }     // ping → pong
                if (opcode == 1) { try { onCommand(c, Encoding.UTF8.GetString(data)); } catch (Exception) { } }
            }
        }

        static byte[] ReadExactly(NetworkStream s, int n)
        {
            byte[] buf = new byte[n];
            int got = 0;
            while (got < n)
            {
                int r = s.Read(buf, got, n - got);
                if (r <= 0) return null;
                got += r;
            }
            return buf;
        }

        public void Send(Client c, string text) { WriteFrame(c, 0x1, Encoding.UTF8.GetBytes(text)); }

        static void WriteFrame(Client c, int opcode, byte[] payload)
        {
            MemoryStream m = new MemoryStream(payload.Length + 10);
            m.WriteByte((byte)(0x80 | opcode));
            if (payload.Length < 126) m.WriteByte((byte)payload.Length);
            else if (payload.Length < 65536) { m.WriteByte(126); m.WriteByte((byte)(payload.Length >> 8)); m.WriteByte((byte)payload.Length); }
            else { m.WriteByte(127); for (int i = 7; i >= 0; i--) m.WriteByte((byte)((long)payload.Length >> (8 * i))); }
            m.Write(payload, 0, payload.Length);
            byte[] frame = m.ToArray();
            try { lock (c.WriteLock) c.Stream.Write(frame, 0, frame.Length); }
            catch (Exception) { c.Alive = false; try { c.Tcp.Close(); } catch (Exception) { } }
        }

        public void Broadcast(string text)
        {
            byte[] payload = Encoding.UTF8.GetBytes(text);
            foreach (Client c in Snapshot()) if (c.Alive) WriteFrame(c, 0x1, payload);
        }

        public void BroadcastPreview(string text)
        {
            byte[] payload = Encoding.UTF8.GetBytes(text);
            foreach (Client c in Snapshot()) if (c.Alive && c.WantsPreview) WriteFrame(c, 0x1, payload);
        }

        Client[] Snapshot() { lock (clients) return clients.ToArray(); }
    }
}
