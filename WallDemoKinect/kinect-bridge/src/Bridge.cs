// Kinect Bridge: reads the Kinect v2 on Windows and streams bodies, hands, faces, audio and a small
// silhouette image as JSON over a WebSocket (ws://127.0.0.1:8181), for the Data Web wall demo.
// C# 5 so it also builds with the csc.exe that ships with Windows (build.bat).
//   KinectBridge.exe [--port 8181] [--remote] [--no-face]
//   --remote: also accept connections from other computers (Windows asks once to allow it in the firewall)
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Threading;
using Microsoft.Kinect;

namespace KinectBridge
{
    public static class Program
    {
        static KinectSensor sensor;
        static BodyFrameReader bodyReader;
        static BodyIndexFrameReader indexReader;
        static AudioBeamFrameReader audioReader;
        static FaceReader faces;
        static Server server;
        static Body[] bodies = new Body[6];
        static readonly byte[] bodyIndex = new byte[512 * 424];
        static DateTime lastPreview = DateTime.MinValue;
        static readonly DateTime start = DateTime.UtcNow;
        static readonly object kinectLock = new object();

        // audio, written by the audio thread, read when a body frame goes out
        static double beamAngle, beamConfidence, audioLevel;
        static ulong speakingId;
        static byte[] audioBuffer = new byte[1024];
        static string runtimeError = null;

        public static void Main(string[] args)
        {
            int port = 8181;
            bool remote = false, useFace = true;
            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--port" && i + 1 < args.Length) port = int.Parse(args[++i], CultureInfo.InvariantCulture);
                else if (args[i] == "--remote") remote = true;
                else if (args[i] == "--no-face") useFace = false;
            }
            Console.WriteLine("Kinect Bridge - ws://" + (remote ? "<dit-ip-adres>" : "127.0.0.1") + ":" + port);

            server = new Server(port, remote, Hello, OnCommand);
            server.Start();
            StartKinect(useFace);
            Thread.Sleep(Timeout.Infinite);   // the Kinect and the server run on their own threads
        }

        // How a program talks to the Kinect v2 (the same pattern in all three demos):
        // 1. KinectSensor.GetDefault() connects to the Kinect runtime ("KinectService", installed with the SDK).
        //    The runtime owns the USB connection and does the heavy work, such as skeleton tracking on the GPU;
        //    our program only receives results. GetDefault() also works with no Kinect plugged in:
        //    IsAvailable / IsAvailableChanged tell whether a sensor is really there (plugging in later works).
        // 2. Each data stream has a "source"; OpenReader() gives a reader whose FrameArrived event fires for
        //    every new frame (bodies 30 per second). The events come on a background thread in a console app.
        // 3. sensor.Open() starts the streams.
        // If the SDK/runtime is not installed, the first call into Microsoft.Kinect.dll throws: we catch that
        // and keep the WebSocket server running, so the wall can show "Kinect runtime missing".
        static void StartKinect(bool useFace)
        {
            try
            {
                sensor = KinectSensor.GetDefault();
                bodies = new Body[sensor.BodyFrameSource.BodyCount];
                bodyReader = sensor.BodyFrameSource.OpenReader();
                bodyReader.FrameArrived += OnBody;
                indexReader = sensor.BodyIndexFrameSource.OpenReader();
                indexReader.FrameArrived += OnBodyIndex;
                audioBuffer = new byte[sensor.AudioSource.SubFrameLengthInBytes];
                audioReader = sensor.AudioSource.OpenReader();
                audioReader.FrameArrived += OnAudio;
                sensor.IsAvailableChanged += delegate(object s, IsAvailableChangedEventArgs e)
                {
                    Console.WriteLine(e.IsAvailable ? "Kinect verbonden" : "Kinect niet verbonden");
                    server.Broadcast(Hello());
                };
                if (useFace)
                {
                    string note;
                    faces = FaceReader.TryCreate(sensor, bodies.Length, out note);
                    Console.WriteLine(faces != null ? "Gezichtsherkenning aan" : "Gezichtsherkenning uit: " + note);
                }
                sensor.Open();
            }
            catch (Exception ex)
            {
                // most likely the Kinect runtime (SDK 2.0) is not installed: keep serving, so the demo can say so
                runtimeError = "Kinect-runtime niet gevonden. Installeer het Kinect for Windows SDK 2.0. (" + ex.GetType().Name + ": " + ex.Message + ")";
                Console.WriteLine(runtimeError);
            }
        }

        // ─── Messages ───────────────────────────────────────────────────────
        static string Hello()
        {
            StringBuilder sb = new StringBuilder("{\"type\":\"hello\",\"version\":1,\"available\":");
            sb.Append(sensor != null && sensor.IsAvailable ? "true" : "false");
            sb.Append(",\"face\":").Append(faces != null ? "true" : "false");
            sb.Append(",\"error\":").Append(Str(runtimeError));
            sb.Append(",\"id\":").Append(Str(sensor != null && sensor.IsAvailable ? sensor.UniqueKinectId : null));
            sb.Append('}');
            return sb.ToString();
        }

        static void OnCommand(Client c, string json)
        {
            // {"cmd":"preview","on":true}: the small silhouette image for the debug view
            if (json.Contains("\"preview\"")) c.WantsPreview = json.Contains("true");
        }

        static void OnBody(object s, BodyFrameArrivedEventArgs e)
        {
            Vector4 floor;
            lock (kinectLock)
            {
                // A frame must be disposed quickly (the using block): while we hold it, the runtime does not
                // deliver new ones. AcquireFrame() returns null when the frame was already replaced.
                using (BodyFrame f = e.FrameReference.AcquireFrame())
                {
                    if (f == null) return;
                    f.GetAndRefreshBodyData(bodies);   // refills the same 6 Body objects: no garbage per frame
                    floor = f.FloorClipPlane;
                }
            }
            if (faces != null) faces.Update(bodies);
            if (server.ClientCount == 0) return;

            // CoordinateMapper converts between the Kinect's spaces: camera space (metres, 3D), depth space
            // (512 x 424 pixels) and colour space (1920 x 1080). Joints come in camera space; u, v in the depth
            // image let the wall's debug view draw skeletons without the SDK.
            CoordinateMapper mapper = sensor.CoordinateMapper;
            StringBuilder sb = new StringBuilder(4096);
            sb.Append("{\"type\":\"frame\",\"t\":").Append(N((DateTime.UtcNow - start).TotalSeconds, "0.000"));
            sb.Append(",\"available\":").Append(sensor.IsAvailable ? "true" : "false");
            sb.Append(",\"floor\":[").Append(N(floor.X)).Append(',').Append(N(floor.Y)).Append(',').Append(N(floor.Z)).Append(',').Append(N(floor.W)).Append(']');
            sb.Append(",\"audio\":{\"angle\":").Append(N(beamAngle)).Append(",\"confidence\":").Append(N(beamConfidence))
              .Append(",\"level\":").Append(N(audioLevel, "0.00000")).Append(",\"speaker\":").Append(speakingId == 0 ? "null" : Str(speakingId.ToString())).Append('}');
            sb.Append(",\"bodies\":[");
            bool first = true;
            for (int i = 0; i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b == null || !b.IsTracked) continue;
                if (!first) sb.Append(',');
                first = false;
                sb.Append("{\"slot\":").Append(i).Append(",\"id\":").Append(Str(b.TrackingId.ToString()));
                // joints in JointType order: [x, y, z (metres, camera space), state 0/1/2, u, v (0..1 in the depth image)]
                sb.Append(",\"joints\":[");
                for (int j = 0; j < 25; j++)
                {
                    Joint jt = b.Joints[(JointType)j];
                    CameraSpacePoint p = jt.Position;
                    if (p.Z < 0.1f) p.Z = 0.1f;
                    DepthSpacePoint d = mapper.MapCameraPointToDepthSpace(p);
                    bool ok = !float.IsInfinity(d.X) && !float.IsInfinity(d.Y);
                    if (j > 0) sb.Append(',');
                    sb.Append('[').Append(N(jt.Position.X)).Append(',').Append(N(jt.Position.Y)).Append(',').Append(N(jt.Position.Z))
                      .Append(',').Append((int)jt.TrackingState)
                      .Append(',').Append(ok ? N(d.X / 512.0) : "null").Append(',').Append(ok ? N(d.Y / 424.0) : "null").Append(']');
                }
                sb.Append(']');
                sb.Append(",\"handLeft\":").Append(Str(Hand(b.HandLeftState))).Append(",\"handLeftConfident\":").Append(b.HandLeftConfidence == TrackingConfidence.High ? "true" : "false");
                sb.Append(",\"handRight\":").Append(Str(Hand(b.HandRightState))).Append(",\"handRightConfident\":").Append(b.HandRightConfidence == TrackingConfidence.High ? "true" : "false");
                sb.Append(",\"lean\":[").Append(N(b.Lean.X)).Append(',').Append(N(b.Lean.Y)).Append("],\"leanTracked\":").Append(b.LeanTrackingState == TrackingState.Tracked ? "true" : "false");
                sb.Append(",\"clipped\":").Append(Str(b.ClippedEdges == FrameEdges.None ? "" : b.ClippedEdges.ToString()));
                sb.Append(",\"restricted\":").Append(b.IsRestricted ? "true" : "false");
                string face = faces != null ? faces.Json(i) : null;
                sb.Append(",\"face\":").Append(face ?? "null");
                sb.Append('}');
            }
            sb.Append("]}");
            // JSON is written by hand: .NET Framework 4 has no built-in JSON writer, and a NuGet package would
            // break the "no Visual Studio needed" build.bat. N() and Str() below keep numbers and strings valid.
            server.Broadcast(sb.ToString());
        }

        static void OnBodyIndex(object s, BodyIndexFrameArrivedEventArgs e)
        {
            if (!server.AnyWantsPreview || (DateTime.UtcNow - lastPreview).TotalMilliseconds < 100) return;   // at most 10× per second
            using (BodyIndexFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.CopyFrameDataToArray(bodyIndex);
            }
            lastPreview = DateTime.UtcNow;
            // a quarter of the resolution (128 × 106): byte per pixel, 0–5 = person, 255 = nobody
            byte[] small = new byte[128 * 106];
            for (int y = 0; y < 106; y++)
                for (int x = 0; x < 128; x++) small[y * 128 + x] = bodyIndex[(y * 4) * 512 + x * 4];
            server.BroadcastPreview("{\"type\":\"preview\",\"w\":128,\"h\":106,\"data\":\"" + Convert.ToBase64String(small) + "\"}");
        }

        static void OnAudio(object s, AudioBeamFrameArrivedEventArgs e)
        {
            AudioBeamFrameList list = e.FrameReference.AcquireBeamFrames();
            if (list == null) return;
            using (list)
            {
                foreach (AudioBeamSubFrame sub in list[0].SubFrames)
                {
                    beamAngle = sub.BeamAngle;
                    beamConfidence = sub.BeamAngleConfidence;
                    sub.CopyFrameDataToArray(audioBuffer);
                    double sum = 0;
                    int n = audioBuffer.Length / 4;
                    for (int k = 0; k < n; k++) { float v = BitConverter.ToSingle(audioBuffer, k * 4); sum += v * v; }
                    audioLevel = Math.Sqrt(sum / Math.Max(1, n));
                    ulong id = 0;
                    foreach (AudioBodyCorrelation c in sub.AudioBodyCorrelations) id = c.BodyTrackingId;
                    speakingId = id;
                }
            }
        }

        // ─── JSON helpers ───────────────────────────────────────────────────
        static string Hand(HandState h)
        {
            switch (h)
            {
                case HandState.Open: return "open";
                case HandState.Closed: return "closed";
                case HandState.Lasso: return "lasso";
                case HandState.NotTracked: return "nottracked";
                default: return "unknown";
            }
        }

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
