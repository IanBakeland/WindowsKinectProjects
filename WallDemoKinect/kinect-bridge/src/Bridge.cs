// Kinect Bridge: reads the Kinect v2 on Windows and streams where people are (one point per person) and, on
// request, a small infrared image as JSON over a WebSocket (ws://127.0.0.1:8181), for the Data Web wall.
// People come from the depth image the moment they step into view, and from the Kinect's skeletons once those
// have locked on (DepthPeople.cs).
// C# 5 so it also builds with the csc.exe that ships with Windows (build.bat).
//   KinectBridge.exe [--port 8181] [--remote] [--selftest]
//   --remote: also accept connections from other computers (Windows asks once to allow it in the firewall)
//   --selftest: check the people tracking on a made-up scene, no Kinect needed
//
// Kept small on purpose: the wall only needs to know where people are and how they move. Face tracking,
// audio and the hand states of the earlier version cost CPU/GPU on the Kinect PC and are gone.
using System;
using System.Globalization;
using System.Text;
using System.Threading;
using Microsoft.Kinect;

namespace KinectBridge
{
    public static class Program
    {
        const int IR_SRC_W = 512, IR_SRC_H = 424;   // the Kinect v2 depth/infrared sensor's fixed resolution
        const int IR_W = IR_SRC_W / 2, IR_H = IR_SRC_H / 2;

        static KinectSensor sensor;
        static MultiSourceFrameReader reader;
        static InfraredFrameReader irReader;
        static Server server;
        static Body[] bodies = new Body[6];
        static string runtimeError = null;

        // Reused every frame: the bridge runs for days, so it makes no garbage per frame where it can avoid it.
        static readonly StringBuilder json = new StringBuilder(2048);
        static readonly ushort[] depth = new ushort[DepthPeople.W * DepthPeople.H];
        static readonly byte[] bodyIndex = new byte[DepthPeople.W * DepthPeople.H];
        static readonly DepthPeople depthPeople = new DepthPeople();
        static readonly Tracker tracker = new Tracker();
        static Tracker.Skel[] skels = new Tracker.Skel[6];
        static readonly ushort[] irRaw = new ushort[IR_SRC_W * IR_SRC_H];
        static readonly byte[] irSmall = new byte[IR_W * IR_H];
        static DateTime lastIr = DateTime.MinValue;

        public static void Main(string[] args)
        {
            int port = 8181;
            bool remote = false;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--port" && i + 1 < args.Length) port = int.Parse(args[++i], CultureInfo.InvariantCulture);
                else if (args[i] == "--remote") remote = true;
                else if (args[i] == "--selftest") Environment.Exit(DepthPeople.SelfTest() ? 0 : 1);
            }
            Console.WriteLine("Kinect Bridge - ws://" + (remote ? "<dit-ip-adres>" : "127.0.0.1") + ":" + port);

            server = new Server(port, remote, Hello, OnCommand);
            server.Start();
            StartKinect();
            Thread.Sleep(Timeout.Infinite);   // the Kinect and the server run on their own threads
        }

        // How a program talks to the Kinect v2:
        // 1. KinectSensor.GetDefault() connects to the Kinect runtime ("KinectService", installed with the SDK).
        //    The runtime owns the USB 3 connection and does the heavy work, such as skeleton tracking on the GPU;
        //    our program only receives results. GetDefault() also works with no Kinect plugged in:
        //    IsAvailable / IsAvailableChanged tell whether a sensor is really there (plugging in later works).
        // 2. Each data stream has a "source"; OpenReader() gives a reader whose FrameArrived event fires for
        //    every new frame (30 per second). The events come on a background thread in a console app.
        //    A multi-source reader delivers several streams of the same moment together.
        // 3. sensor.Open() starts the streams.
        // If the SDK/runtime is not installed, the first call into Microsoft.Kinect.dll throws: we catch that
        // and keep the WebSocket server running, so the wall can show "Kinect runtime missing".
        static void StartKinect()
        {
            try
            {
                sensor = KinectSensor.GetDefault();
                bodies = new Body[sensor.BodyFrameSource.BodyCount];
                skels = new Tracker.Skel[bodies.Length];
                // skeletons, plus depth and body index for the people the skeleton tracking has not found yet
                reader = sensor.OpenMultiSourceFrameReader(FrameSourceTypes.Body | FrameSourceTypes.Depth | FrameSourceTypes.BodyIndex);
                reader.MultiSourceFrameArrived += OnFrame;
                // Paused until a client opens the debug view: a paused reader raises no events at all.
                irReader = sensor.InfraredFrameSource.OpenReader();
                irReader.IsPaused = true;
                irReader.FrameArrived += OnInfrared;
                sensor.IsAvailableChanged += delegate(object s, IsAvailableChangedEventArgs e)
                {
                    Console.WriteLine(e.IsAvailable ? "Kinect verbonden" : "Kinect niet verbonden");
                    server.Broadcast(Hello());
                };
                sensor.Open();
            }
            catch (Exception ex)
            {
                // most likely the Kinect runtime (SDK 2.0) is not installed: keep serving, so the wall can say so
                runtimeError = "Kinect-runtime niet gevonden. Installeer het Kinect for Windows SDK 2.0. (" + ex.GetType().Name + ": " + ex.Message + ")";
                Console.WriteLine(runtimeError);
            }
        }

        // ─── Messages ───────────────────────────────────────────────────────
        static string Hello()
        {
            StringBuilder sb = new StringBuilder("{\"type\":\"hello\",\"version\":2,\"available\":");
            sb.Append(sensor != null && sensor.IsAvailable ? "true" : "false");
            sb.Append(",\"error\":").Append(Str(runtimeError));
            sb.Append(",\"id\":").Append(Str(sensor != null && sensor.IsAvailable ? sensor.UniqueKinectId : null));
            sb.Append('}');
            return sb.ToString();
        }

        static void OnCommand(Client c, string cmd)
        {
            // {"cmd":"preview","on":true}: the infrared image for the debug view
            if (!cmd.Contains("\"preview\"")) return;
            c.WantsPreview = cmd.Contains("true");
            if (irReader != null) irReader.IsPaused = !server.AnyWantsPreview;
        }

        static void OnFrame(object s, MultiSourceFrameArrivedEventArgs e)
        {
            if (server.ClientCount == 0) return;   // nobody listening: skip the frame (not acquiring it is fine)
            MultiSourceFrame m = e.FrameReference.AcquireFrame();
            if (m == null) return;
            double t;
            // Each frame must be disposed quickly (the using blocks): while we hold it, the runtime does not
            // deliver new ones. AcquireFrame() returns null when the frame was already replaced.
            using (BodyFrame f = m.BodyFrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.GetAndRefreshBodyData(bodies);   // refills the same 6 Body objects: no garbage per frame
                // The sensor's own clock (exact 1/30 s steps): walking speeds computed from it do not jitter
                // with USB or thread timing, as they would with the time the event happens to arrive.
                t = f.RelativeTime.TotalSeconds;
            }
            using (DepthFrame f = m.DepthFrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.CopyFrameDataToArray(depth);
            }
            using (BodyIndexFrame f = m.BodyIndexFrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.CopyFrameDataToArray(bodyIndex);
            }

            // Skeletons: one point per person, SpineMid, the steadiest joint while walking (hands and feet swing,
            // the head bobs). Camera space = metres from the sensor: x to the sensor's left, y up, z straight out.
            // u, v place it in the depth image, which is the same pixel grid as the infrared image.
            CoordinateMapper mapper = sensor.CoordinateMapper;
            int n = 0;
            for (int i = 0; i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b == null || !b.IsTracked) continue;
                Joint j = b.Joints[JointType.SpineMid];
                if (j.TrackingState == TrackingState.NotTracked) continue;
                CameraSpacePoint p = j.Position;
                CameraSpacePoint pm = p;
                if (pm.Z < 0.1f) pm.Z = 0.1f;   // the mapper returns -infinity for points at the sensor
                DepthSpacePoint d = mapper.MapCameraPointToDepthSpace(pm);
                skels[n].Id = b.TrackingId;
                skels[n].X = p.X; skels[n].Y = p.Y; skels[n].Z = p.Z;
                skels[n].HasUV = !float.IsInfinity(d.X) && !float.IsInfinity(d.Y);
                skels[n].U = d.X / IR_SRC_W; skels[n].V = d.Y / IR_SRC_H;
                n++;
            }
            depthPeople.Process(depth, bodyIndex);
            tracker.Update(t, skels, n, depthPeople.Blobs, depthPeople.Count);

            json.Length = 0;
            json.Append("{\"type\":\"frame\",\"t\":").Append(N(t, "0.0000"));
            json.Append(",\"available\":").Append(sensor.IsAvailable ? "true" : "false");
            json.Append(",\"bodies\":[");
            bool first = true;
            for (int i = 0; i < tracker.Tracks.Length; i++)
            {
                Tracker.Track k = tracker.Tracks[i];
                if (!k.Reported) continue;
                if (!first) json.Append(',');
                first = false;
                json.Append("{\"slot\":").Append(i).Append(",\"id\":").Append(Str(k.Id.ToString(CultureInfo.InvariantCulture)));
                json.Append(",\"p\":[").Append(N(k.X)).Append(',').Append(N(k.Y)).Append(',').Append(N(k.Z)).Append(']');
                json.Append(",\"uv\":");
                if (k.HasUV) json.Append('[').Append(N(k.U)).Append(',').Append(N(k.V)).Append(']');
                else json.Append("null");
                json.Append('}');
            }
            json.Append("]}");
            // JSON is written by hand: .NET Framework 4 has no built-in JSON writer, and a NuGet package would
            // break the "no Visual Studio needed" build.bat. N() and Str() below keep numbers and strings valid.
            server.Broadcast(json.ToString());
        }

        static void OnInfrared(object s, InfraredFrameArrivedEventArgs e)
        {
            // the client that asked may have disconnected since: pause again
            if (!server.AnyWantsPreview) { irReader.IsPaused = true; return; }
            if ((DateTime.UtcNow - lastIr).TotalMilliseconds < 100) return;   // 10 per second is plenty to debug
            using (InfraredFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.CopyFrameDataToArray(irRaw);
            }
            lastIr = DateTime.UtcNow;
            // Half resolution (each pixel the average of 2 x 2, which also halves the sensor noise) and 16 to 8 bit.
            // The raw values are mostly dark; the scale follows Microsoft's InfraredBasics sample: an average scene
            // is 8 % of the range, and 3 standard deviations above that is white.
            const double white = 4 * 65535 * 0.08 * 3.0;
            for (int y = 0; y < IR_H; y++)
            {
                int row = y * 2 * IR_SRC_W;
                for (int x = 0; x < IR_W; x++)
                {
                    int i = row + x * 2;
                    double v = (irRaw[i] + irRaw[i + 1] + irRaw[i + IR_SRC_W] + irRaw[i + IR_SRC_W + 1]) / white;
                    irSmall[y * IR_W + x] = (byte)(v >= 1 ? 255 : v * 255);
                }
            }
            server.BroadcastPreview("{\"type\":\"ir\",\"w\":" + IR_W + ",\"h\":" + IR_H + ",\"data\":\"" + Convert.ToBase64String(irSmall) + "\"}");
        }

        // ─── JSON helpers ───────────────────────────────────────────────────
        public static string N(double v) { return N(v, "0.####"); }
        public static string N(double v, string fmt)
        {
            if (double.IsNaN(v) || double.IsInfinity(v)) return "0";
            return v.ToString(fmt, CultureInfo.InvariantCulture);
        }

        public static string Str(string s)
        {
            if (s == null) return "null";
            StringBuilder sb = new StringBuilder("\"");
            foreach (char c in s)
            {
                if (c == '"' || c == '\\') sb.Append('\\').Append(c);
                else if (c < 32) sb.Append(' ');
                else sb.Append(c);
            }
            return sb.Append('"').ToString();
        }
    }
}
