// Kinect v2 Explorer: test tool for the Kinect v2 (Xbox One) on Windows.
// Shows every stream (colour, depth, infrared, long-exposure infrared, body index, green screen) with the
// skeleton, hands, face and audio data on top, each part switchable. Written in C# 5 so it builds with the
// csc.exe that ships with Windows (build.bat), without Visual Studio.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Kinect;

namespace KinectExplorer
{
    enum ViewMode { Color, Depth, Infrared, LongInfrared, BodyIndex, GreenScreen, None }

    // what the face tracker found for one person (filled in FaceTracker.cs)
    public class FaceInfo
    {
        public Rect BoxColor, BoxInfrared;
        public Point[] PointsColor, PointsInfrared;
        public string Text;
    }

    public class MainWindow : Window
    {
        // ─── Kinect ─────────────────────────────────────────────────────────
        const int DW = 512, DH = 424, CW = 1920, CH = 1080;   // depth/infrared and colour resolution
        KinectSensor sensor;
        CoordinateMapper mapper;
        ColorFrameReader colorReader;
        DepthFrameReader depthReader;
        InfraredFrameReader irReader;
        LongExposureInfraredFrameReader longIrReader;
        BodyIndexFrameReader indexReader;
        BodyFrameReader bodyReader;
        AudioBeamFrameReader audioReader;
        FaceTracker faces;
        string faceNote = "";

        Body[] bodies = new Body[6];
        Vector4 floor;
        ushort depthMinReliable = 500, depthMaxReliable = 4500;
        readonly ushort[] depthData = new ushort[DW * DH];
        readonly ushort[] irData = new ushort[DW * DH];
        readonly byte[] bodyIndexData = new byte[DW * DH];
        readonly byte[] colorPixels = new byte[CW * CH * 4];
        readonly byte[] smallPixels = new byte[DW * DH * 4];
        readonly byte[] greenPixels = new byte[CW * CH * 4];
        readonly DepthSpacePoint[] colorToDepth = new DepthSpacePoint[CW * CH];
        WriteableBitmap colorBitmap, smallBitmap, greenBitmap;

        // audio
        byte[] audioBuffer = new byte[1024];
        double beamAngle, beamConfidence, audioLevel;
        ulong speakingId;

        // frame counters, turned into fps once per second
        int nColor, nDepth, nIr, nLongIr, nIndex, nBody, nAudio, bodyTick;
        string fpsText = "";

        ViewMode view = ViewMode.Color;
        StreamWriter log;
        DateTime logStart;

        // ─── UI ─────────────────────────────────────────────────────────────
        static readonly Brush Bg = new SolidColorBrush(Color.FromRgb(0x15, 0x15, 0x1A));
        static readonly Brush Panel = new SolidColorBrush(Color.FromRgb(0x1E, 0x1E, 0x25));
        static readonly Brush Fg = new SolidColorBrush(Color.FromRgb(0xE8, 0xE6, 0xE0));
        static readonly Brush Dim = new SolidColorBrush(Color.FromRgb(0x9A, 0x98, 0x92));
        static readonly Brush Accent = new SolidColorBrush(Color.FromRgb(0xE0, 0x5A, 0x4F));
        static readonly Color[] BodyColors = {
            Color.FromRgb(0x4F, 0xC3, 0xF7), Color.FromRgb(0xFF, 0xB7, 0x4D), Color.FromRgb(0x81, 0xC7, 0x84),
            Color.FromRgb(0xF0, 0x62, 0x92), Color.FromRgb(0xBA, 0x68, 0xC8), Color.FromRgb(0xFF, 0xF1, 0x76) };
        static readonly JointType[,] Bones = {
            { JointType.Head, JointType.Neck }, { JointType.Neck, JointType.SpineShoulder }, { JointType.SpineShoulder, JointType.SpineMid },
            { JointType.SpineMid, JointType.SpineBase }, { JointType.SpineShoulder, JointType.ShoulderRight }, { JointType.SpineShoulder, JointType.ShoulderLeft },
            { JointType.SpineBase, JointType.HipRight }, { JointType.SpineBase, JointType.HipLeft },
            { JointType.ShoulderRight, JointType.ElbowRight }, { JointType.ElbowRight, JointType.WristRight }, { JointType.WristRight, JointType.HandRight },
            { JointType.HandRight, JointType.HandTipRight }, { JointType.WristRight, JointType.ThumbRight },
            { JointType.ShoulderLeft, JointType.ElbowLeft }, { JointType.ElbowLeft, JointType.WristLeft }, { JointType.WristLeft, JointType.HandLeft },
            { JointType.HandLeft, JointType.HandTipLeft }, { JointType.WristLeft, JointType.ThumbLeft },
            { JointType.HipRight, JointType.KneeRight }, { JointType.KneeRight, JointType.AnkleRight }, { JointType.AnkleRight, JointType.FootRight },
            { JointType.HipLeft, JointType.KneeLeft }, { JointType.KneeLeft, JointType.AnkleLeft }, { JointType.AnkleLeft, JointType.FootLeft } };

        Grid viewGrid;
        Image image;
        Canvas overlay;
        TextBlock statusText, bodyText, coordText, faceText, audioText, logText;
        Rectangle levelBar;
        CheckBox chkMirror, chkHeat, chkSkeleton, chkJointNames, chkHands, chkHandConfidence, chkOrientation,
            chkClipped, chkLean, chkFace, chkAudio, chkCoords, chkLog;
        Slider sldMin, sldMax, sldGain;

        public MainWindow()
        {
            Title = "Kinect v2 Explorer";
            Width = 1600; Height = 960;
            Background = Bg;
            colorBitmap = new WriteableBitmap(CW, CH, 96, 96, PixelFormats.Bgra32, null);
            smallBitmap = new WriteableBitmap(DW, DH, 96, 96, PixelFormats.Bgra32, null);
            greenBitmap = new WriteableBitmap(CW, CH, 96, 96, PixelFormats.Bgra32, null);
            BuildUi();
            SetView(ViewMode.Color);
            Loaded += delegate { StartKinect(); };
            Closing += delegate { StopKinect(); };
            DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            timer.Tick += delegate { UpdateFps(); };
            timer.Start();
        }

        // ─── Start / stop ───────────────────────────────────────────────────
        // Opens a reader for every stream at once, so the fps of each stream can be shown. The handlers below
        // return early (without copying pixels) for streams the current view does not show, which keeps the
        // unused streams cheap.
        // In WPF the FrameArrived events arrive on the UI thread, so the handlers can touch the window directly.
        void StartKinect()
        {
            try
            {
                sensor = KinectSensor.GetDefault();
            }
            catch (Exception ex)
            {
                statusText.Text = "Kinect-runtime niet gevonden. Is het Kinect for Windows SDK 2.0 geïnstalleerd?\n" + ex.Message;
                return;
            }
            mapper = sensor.CoordinateMapper;
            bodies = new Body[sensor.BodyFrameSource.BodyCount];
            depthMinReliable = sensor.DepthFrameSource.DepthMinReliableDistance;
            depthMaxReliable = sensor.DepthFrameSource.DepthMaxReliableDistance;
            sensor.IsAvailableChanged += delegate { UpdateFps(); };

            colorReader = sensor.ColorFrameSource.OpenReader();
            colorReader.FrameArrived += OnColor;
            depthReader = sensor.DepthFrameSource.OpenReader();
            depthReader.FrameArrived += OnDepth;
            irReader = sensor.InfraredFrameSource.OpenReader();
            irReader.FrameArrived += OnInfrared;
            longIrReader = sensor.LongExposureInfraredFrameSource.OpenReader();
            longIrReader.FrameArrived += OnLongInfrared;
            indexReader = sensor.BodyIndexFrameSource.OpenReader();
            indexReader.FrameArrived += OnBodyIndex;
            bodyReader = sensor.BodyFrameSource.OpenReader();
            bodyReader.FrameArrived += OnBody;
            audioBuffer = new byte[sensor.AudioSource.SubFrameLengthInBytes];
            audioReader = sensor.AudioSource.OpenReader();
            audioReader.FrameArrived += OnAudio;

            faces = FaceTracker.TryCreate(sensor, bodies.Length, out faceNote);
            if (faces == null) { chkFace.IsChecked = false; chkFace.IsEnabled = false; faceText.Text = faceNote; }

            sensor.Open();
            UpdateFps();
        }

        void StopKinect()
        {
            StopLog();
            if (faces != null) faces.Dispose();
            IDisposable[] all = { colorReader, depthReader, irReader, longIrReader, indexReader, bodyReader, audioReader };
            foreach (IDisposable d in all) if (d != null) d.Dispose();
            if (sensor != null) sensor.Close();
        }

        // ─── Frames ─────────────────────────────────────────────────────────
        void OnColor(object s, ColorFrameArrivedEventArgs e)
        {
            using (ColorFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nColor++;
                if (view != ViewMode.Color && view != ViewMode.GreenScreen) return;
                f.CopyConvertedFrameDataToArray(colorPixels, ColorImageFormat.Bgra);
            }
            if (view == ViewMode.Color) colorBitmap.WritePixels(new Int32Rect(0, 0, CW, CH), colorPixels, CW * 4, 0);
            else ComposeGreenScreen();
        }

        void OnDepth(object s, DepthFrameArrivedEventArgs e)
        {
            using (DepthFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nDepth++;
                if (view != ViewMode.Depth && view != ViewMode.BodyIndex && view != ViewMode.GreenScreen) return;
                f.CopyFrameDataToArray(depthData);
            }
            if (view == ViewMode.Depth) RenderDepth();
        }

        void OnInfrared(object s, InfraredFrameArrivedEventArgs e)
        {
            using (InfraredFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nIr++;
                if (view != ViewMode.Infrared) return;
                f.CopyFrameDataToArray(irData);
            }
            RenderInfrared();
        }

        void OnLongInfrared(object s, LongExposureInfraredFrameArrivedEventArgs e)
        {
            using (LongExposureInfraredFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nLongIr++;
                if (view != ViewMode.LongInfrared) return;
                f.CopyFrameDataToArray(irData);
            }
            RenderInfrared();
        }

        void OnBodyIndex(object s, BodyIndexFrameArrivedEventArgs e)
        {
            using (BodyIndexFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nIndex++;
                if (view != ViewMode.BodyIndex && view != ViewMode.GreenScreen) return;
                f.CopyFrameDataToArray(bodyIndexData);
            }
            if (view == ViewMode.BodyIndex) RenderBodyIndex();
        }

        void OnBody(object s, BodyFrameArrivedEventArgs e)
        {
            using (BodyFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                nBody++;
                f.GetAndRefreshBodyData(bodies);
                floor = f.FloorClipPlane;
            }
            if (faces != null) faces.Update(bodies);
            WriteLog();
            DrawOverlay();
            if (++bodyTick % 3 == 0) UpdateTexts();   // text 10× per second is plenty
        }

        void OnAudio(object s, AudioBeamFrameArrivedEventArgs e)
        {
            AudioBeamFrameList list = e.FrameReference.AcquireBeamFrames();
            if (list == null) return;
            using (list)
            {
                nAudio++;
                foreach (AudioBeamSubFrame sub in list[0].SubFrames)
                {
                    beamAngle = sub.BeamAngle;
                    beamConfidence = sub.BeamAngleConfidence;
                    sub.CopyFrameDataToArray(audioBuffer);
                    double sum = 0;
                    int n = audioBuffer.Length / 4;
                    for (int k = 0; k < n; k++) { float v = BitConverter.ToSingle(audioBuffer, k * 4); sum += v * v; }
                    audioLevel = Math.Sqrt(sum / Math.Max(1, n));
                    speakingId = 0;
                    foreach (AudioBodyCorrelation c in sub.AudioBodyCorrelations) speakingId = c.BodyTrackingId;
                }
            }
        }

        // ─── Images ─────────────────────────────────────────────────────────
        void RenderDepth()
        {
            int min = (int)sldMin.Value, max = Math.Max(min + 1, (int)sldMax.Value);
            bool heat = chkHeat.IsChecked == true;
            for (int i = 0; i < depthData.Length; i++)
            {
                int d = depthData[i], o = i * 4;
                byte r, g, b;
                if (d == 0) { r = 45; g = 0; b = 55; }                     // no measurement (too near, too far, shiny or black)
                else if (d < min || d > max) { r = g = b = 22; }
                else
                {
                    double t = (d - min) / (double)(max - min);
                    if (heat) Heat(t, out r, out g, out b);
                    else r = g = b = (byte)(255 - t * 225);                 // near = bright
                }
                smallPixels[o] = b; smallPixels[o + 1] = g; smallPixels[o + 2] = r; smallPixels[o + 3] = 255;
            }
            smallBitmap.WritePixels(new Int32Rect(0, 0, DW, DH), smallPixels, DW * 4, 0);
        }

        void RenderInfrared()
        {
            double gain = sldGain.Value;
            for (int i = 0; i < irData.Length; i++)
            {
                double v = Math.Min(1.0, irData[i] / 65535.0 * gain);
                byte g = (byte)(Math.Sqrt(v) * 255);
                int o = i * 4;
                smallPixels[o] = g; smallPixels[o + 1] = g; smallPixels[o + 2] = g; smallPixels[o + 3] = 255;
            }
            smallBitmap.WritePixels(new Int32Rect(0, 0, DW, DH), smallPixels, DW * 4, 0);
        }

        void RenderBodyIndex()
        {
            for (int i = 0; i < bodyIndexData.Length; i++)
            {
                int idx = bodyIndexData[i], o = i * 4;
                byte grey = depthData[i] == 0 ? (byte)10 : (byte)(70 - Math.Min(60, depthData[i] / 80));
                if (idx < BodyColors.Length)
                {
                    Color c = BodyColors[idx];
                    smallPixels[o] = c.B; smallPixels[o + 1] = c.G; smallPixels[o + 2] = c.R;
                }
                else { smallPixels[o] = grey; smallPixels[o + 1] = grey; smallPixels[o + 2] = grey; }
                smallPixels[o + 3] = 255;
            }
            smallBitmap.WritePixels(new Int32Rect(0, 0, DW, DH), smallPixels, DW * 4, 0);
        }

        // only the people, cut out of the colour image (uses the latest depth and body index frames)
        void ComposeGreenScreen()
        {
            mapper.MapColorFrameToDepthSpace(depthData, colorToDepth);
            for (int i = 0; i < colorToDepth.Length; i++)
            {
                DepthSpacePoint p = colorToDepth[i];
                int o = i * 4;
                bool person = false;
                if (!float.IsNegativeInfinity(p.X) && !float.IsNegativeInfinity(p.Y))
                {
                    int x = (int)(p.X + 0.5f), y = (int)(p.Y + 0.5f);
                    if (x >= 0 && x < DW && y >= 0 && y < DH) person = bodyIndexData[y * DW + x] != 255;
                }
                if (person) { greenPixels[o] = colorPixels[o]; greenPixels[o + 1] = colorPixels[o + 1]; greenPixels[o + 2] = colorPixels[o + 2]; }
                else { greenPixels[o] = 40; greenPixels[o + 1] = 120; greenPixels[o + 2] = 30; }
                greenPixels[o + 3] = 255;
            }
            greenBitmap.WritePixels(new Int32Rect(0, 0, CW, CH), greenPixels, CW * 4, 0);
        }

        static void Heat(double t, out byte r, out byte g, out byte b)   // near = red, far = blue
        {
            double h = t * 240.0 / 60.0;
            int i = (int)Math.Floor(h);
            double f = h - i, q = 1 - f;
            double rr, gg, bb;
            switch (i)
            {
                case 0: rr = 1; gg = f; bb = 0; break;
                case 1: rr = q; gg = 1; bb = 0; break;
                case 2: rr = 0; gg = 1; bb = f; break;
                case 3: rr = 0; gg = q; bb = 1; break;
                default: rr = 0; gg = 0; bb = 1; break;
            }
            r = (byte)(rr * 255); g = (byte)(gg * 255); b = (byte)(bb * 255);
        }

        // ─── Overlay: skeleton, hands, face, audio ──────────────────────────
        bool ColorSpace { get { return view == ViewMode.Color || view == ViewMode.GreenScreen; } }
        bool Mirror { get { return chkMirror.IsChecked == true; } }
        static bool On(CheckBox c) { return c.IsChecked == true; }

        bool TryMap(CameraSpacePoint p, out Point pt)
        {
            if (p.Z < 0) p.Z = 0.1f;   // inferred joints can land behind the sensor
            float x, y;
            if (ColorSpace) { ColorSpacePoint c = mapper.MapCameraPointToColorSpace(p); x = c.X; y = c.Y; }
            else { DepthSpacePoint d = mapper.MapCameraPointToDepthSpace(p); x = d.X; y = d.Y; }
            if (float.IsInfinity(x) || float.IsInfinity(y) || float.IsNaN(x) || float.IsNaN(y)) { pt = new Point(); return false; }
            if (Mirror) x = (ColorSpace ? CW : DW) - x;
            pt = new Point(x, y);
            return true;
        }

        void DrawOverlay()
        {
            overlay.Children.Clear();
            if (mapper == null) return;
            double W = ColorSpace ? CW : DW, H = ColorSpace ? CH : DH, s = W / DW;
            if (On(chkAudio)) DrawAudioBeam(W, H, s);
            for (int i = 0; i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b == null || !b.IsTracked) continue;
                Color col = BodyColors[i % BodyColors.Length];
                Dictionary<JointType, Point> pts = new Dictionary<JointType, Point>();
                foreach (KeyValuePair<JointType, Joint> kv in b.Joints)
                {
                    Point p;
                    if (kv.Value.TrackingState != TrackingState.NotTracked && TryMap(kv.Value.Position, out p)) pts[kv.Key] = p;
                }

                if (On(chkSkeleton))
                {
                    for (int k = 0; k < Bones.GetLength(0); k++)
                    {
                        JointType a = Bones[k, 0], z = Bones[k, 1];
                        if (!pts.ContainsKey(a) || !pts.ContainsKey(z)) continue;
                        bool solid = b.Joints[a].TrackingState == TrackingState.Tracked && b.Joints[z].TrackingState == TrackingState.Tracked;
                        AddLine(pts[a], pts[z], solid ? col : Color.FromArgb(160, 150, 150, 150), (solid ? 4 : 1.5) * s, !solid);
                    }
                    foreach (KeyValuePair<JointType, Point> kv in pts)
                    {
                        bool tracked = b.Joints[kv.Key].TrackingState == TrackingState.Tracked;
                        AddDot(kv.Value, (tracked ? 3.5 : 2.5) * s, tracked ? col : Colors.Yellow);
                    }
                }
                if (On(chkJointNames))
                    foreach (KeyValuePair<JointType, Point> kv in pts) AddText(kv.Key.ToString(), kv.Value.X + 4 * s, kv.Value.Y - 4 * s, 7 * s, Colors.White);
                if (On(chkOrientation)) DrawOrientations(b, s);
                if (On(chkHands))
                {
                    DrawHand(pts, JointType.HandLeft, b.HandLeftState, b.HandLeftConfidence, s);
                    DrawHand(pts, JointType.HandRight, b.HandRightState, b.HandRightConfidence, s);
                }
                if (On(chkLean) && pts.ContainsKey(JointType.SpineShoulder))
                {
                    Point a = pts[JointType.SpineShoulder];
                    double lx = Mirror ? -b.Lean.X : b.Lean.X;
                    Point z = new Point(a.X + lx * 60 * s, a.Y - b.Lean.Y * 60 * s);
                    AddLine(a, z, Colors.White, 3 * s, false);
                    AddDot(z, 4 * s, Colors.White);
                }
                if (On(chkClipped) && b.ClippedEdges != FrameEdges.None) DrawClipped(b.ClippedEdges, W, H, s);
                if (On(chkAudio) && speakingId != 0 && speakingId == b.TrackingId && pts.ContainsKey(JointType.Head))
                {
                    Point h = pts[JointType.Head];
                    AddRing(h, 26 * s, Colors.White, 2 * s);
                    AddText("spreekt", h.X + 28 * s, h.Y - 6 * s, 9 * s, Colors.White);
                }
                if (On(chkFace) && faces != null) DrawFace(faces.Get(i), col, s);
                if (pts.ContainsKey(JointType.Head))
                    AddText("Persoon " + (i + 1), pts[JointType.Head].X - 20 * s, pts[JointType.Head].Y - 40 * s, 9 * s, col);
            }
        }

        void DrawHand(Dictionary<JointType, Point> pts, JointType joint, HandState state, TrackingConfidence conf, double s)
        {
            if (!pts.ContainsKey(joint)) return;
            Color c;
            switch (state)
            {
                case HandState.Open: c = Color.FromArgb(110, 80, 220, 100); break;
                case HandState.Closed: c = Color.FromArgb(130, 235, 70, 60); break;
                case HandState.Lasso: c = Color.FromArgb(120, 70, 140, 255); break;
                default: return;
            }
            Point p = pts[joint];
            AddDot(p, 14 * s, c);
            if (On(chkHandConfidence))
                AddText(HandName(state) + " · " + (conf == TrackingConfidence.High ? "zeker" : "onzeker"), p.X + 15 * s, p.Y - 5 * s, 8 * s, Colors.White);
        }

        void DrawOrientations(Body b, double s)
        {
            foreach (KeyValuePair<JointType, JointOrientation> kv in b.JointOrientations)
            {
                Vector4 q = kv.Value.Orientation;
                if (q.X == 0 && q.Y == 0 && q.Z == 0 && q.W == 0) continue;   // end joints have no orientation
                Joint j = b.Joints[kv.Key];
                if (j.TrackingState != TrackingState.Tracked) continue;
                Point o;
                if (!TryMap(j.Position, out o)) continue;
                double[][] axes = { new double[] { 1, 0, 0 }, new double[] { 0, 1, 0 }, new double[] { 0, 0, 1 } };
                Color[] cols = { Colors.Red, Colors.LimeGreen, Colors.DodgerBlue };
                for (int a = 0; a < 3; a++)
                {
                    CameraSpacePoint r = Rotate(q, axes[a][0] * 0.06, axes[a][1] * 0.06, axes[a][2] * 0.06);
                    CameraSpacePoint end = new CameraSpacePoint { X = j.Position.X + r.X, Y = j.Position.Y + r.Y, Z = j.Position.Z + r.Z };
                    Point e;
                    if (TryMap(end, out e)) AddLine(o, e, cols[a], 1.5 * s, false);
                }
            }
        }

        static CameraSpacePoint Rotate(Vector4 q, double vx, double vy, double vz)
        {
            double tx = 2 * (q.Y * vz - q.Z * vy), ty = 2 * (q.Z * vx - q.X * vz), tz = 2 * (q.X * vy - q.Y * vx);
            return new CameraSpacePoint
            {
                X = (float)(vx + q.W * tx + (q.Y * tz - q.Z * ty)),
                Y = (float)(vy + q.W * ty + (q.Z * tx - q.X * tz)),
                Z = (float)(vz + q.W * tz + (q.X * ty - q.Y * tx)),
            };
        }

        void DrawClipped(FrameEdges edges, double W, double H, double s)
        {
            double t = 8 * s;
            Color c = Color.FromArgb(150, 235, 60, 50);
            bool left = (edges & FrameEdges.Left) != 0, right = (edges & FrameEdges.Right) != 0;
            if (Mirror) { bool tmp = left; left = right; right = tmp; }
            if ((edges & FrameEdges.Top) != 0) AddRect(0, 0, W, t, c);
            if ((edges & FrameEdges.Bottom) != 0) AddRect(0, H - t, W, t, c);
            if (left) AddRect(0, 0, t, H, c);
            if (right) AddRect(W - t, 0, t, H, c);
        }

        void DrawAudioBeam(double W, double H, double s)
        {
            double a = Mirror ? -beamAngle : beamAngle;
            Point o = new Point(W / 2, H);
            Point e = new Point(W / 2 + Math.Sin(a) * H * 0.55, H - Math.Cos(a) * H * 0.55);
            byte alpha = (byte)(60 + 180 * Math.Min(1.0, beamConfidence));
            AddLine(o, e, Color.FromArgb(alpha, 255, 255, 255), (2 + 6 * beamConfidence) * s, false);
        }

        void DrawFace(FaceInfo f, Color col, double s)
        {
            if (f == null) return;
            Rect box = ColorSpace ? f.BoxColor : f.BoxInfrared;
            Point[] pts = ColorSpace ? f.PointsColor : f.PointsInfrared;
            double W = ColorSpace ? CW : DW;
            if (Mirror) box = new Rect(W - box.Right, box.Top, box.Width, box.Height);
            Rectangle r = new Rectangle { Width = box.Width, Height = box.Height, Stroke = new SolidColorBrush(col), StrokeThickness = 2 * s };
            Canvas.SetLeft(r, box.Left); Canvas.SetTop(r, box.Top);
            overlay.Children.Add(r);
            foreach (Point p in pts) AddDot(Mirror ? new Point(W - p.X, p.Y) : p, 2.5 * s, Colors.White);
        }

        void AddLine(Point a, Point b, Color c, double w, bool dashed)
        {
            Line l = new Line { X1 = a.X, Y1 = a.Y, X2 = b.X, Y2 = b.Y, Stroke = new SolidColorBrush(c), StrokeThickness = w, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
            if (dashed) l.StrokeDashArray = new DoubleCollection { 2, 2 };
            overlay.Children.Add(l);
        }

        void AddDot(Point p, double r, Color c)
        {
            Ellipse e = new Ellipse { Width = 2 * r, Height = 2 * r, Fill = new SolidColorBrush(c) };
            Canvas.SetLeft(e, p.X - r); Canvas.SetTop(e, p.Y - r);
            overlay.Children.Add(e);
        }

        void AddRing(Point p, double r, Color c, double w)
        {
            Ellipse e = new Ellipse { Width = 2 * r, Height = 2 * r, Stroke = new SolidColorBrush(c), StrokeThickness = w };
            Canvas.SetLeft(e, p.X - r); Canvas.SetTop(e, p.Y - r);
            overlay.Children.Add(e);
        }

        void AddRect(double x, double y, double w, double h, Color c)
        {
            Rectangle r = new Rectangle { Width = w, Height = h, Fill = new SolidColorBrush(c) };
            Canvas.SetLeft(r, x); Canvas.SetTop(r, y);
            overlay.Children.Add(r);
        }

        void AddText(string text, double x, double y, double size, Color c)
        {
            TextBlock t = new TextBlock { Text = text, FontSize = size, Foreground = new SolidColorBrush(c), FontWeight = FontWeights.SemiBold };
            t.Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 3, ShadowDepth = 0, Opacity = 0.9 };
            Canvas.SetLeft(t, x); Canvas.SetTop(t, y);
            overlay.Children.Add(t);
        }

        // ─── Text panels ────────────────────────────────────────────────────
        static string F(double v, string fmt) { return v.ToString(fmt, CultureInfo.InvariantCulture); }

        static string HandName(HandState h)
        {
            switch (h)
            {
                case HandState.Open: return "open";
                case HandState.Closed: return "dicht";
                case HandState.Lasso: return "lasso (2 vingers)";
                case HandState.NotTracked: return "niet gevolgd";
                default: return "onbekend";
            }
        }

        void UpdateTexts()
        {
            StringBuilder sb = new StringBuilder(), faceSb = new StringBuilder();
            Body first = null;
            int count = 0;
            for (int i = 0; i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b == null || !b.IsTracked) continue;
                count++;
                if (first == null) first = b;
                Joint spine = b.Joints[JointType.SpineMid], hl = b.Joints[JointType.HandLeft], hr = b.Joints[JointType.HandRight];
                sb.AppendLine("Persoon " + (i + 1) + "   (id " + b.TrackingId + ")");
                sb.AppendLine("  afstand romp    " + F(spine.Position.Z, "0.00") + " m,  zijwaarts " + F(spine.Position.X, "+0.00;-0.00") + " m");
                sb.AppendLine("  linkerhand      " + HandName(b.HandLeftState) + (b.HandLeftConfidence == TrackingConfidence.High ? " (zeker)" : " (onzeker)") + ", " + F(hl.Position.Z, "0.00") + " m");
                sb.AppendLine("  rechterhand     " + HandName(b.HandRightState) + (b.HandRightConfidence == TrackingConfidence.High ? " (zeker)" : " (onzeker)") + ", " + F(hr.Position.Z, "0.00") + " m");
                sb.AppendLine("  leunen          x " + F(b.Lean.X, "+0.00;-0.00") + ", y " + F(b.Lean.Y, "+0.00;-0.00") + "  (" + b.LeanTrackingState + ")");
                sb.AppendLine("  buiten beeld    " + (b.ClippedEdges == FrameEdges.None ? "nee" : b.ClippedEdges.ToString()));
                sb.AppendLine("  beperkt         " + (b.IsRestricted ? "ja" : "nee") + "   (aandacht en uitdrukking: zie Gezicht)");
                sb.AppendLine();
                if (faces != null)
                {
                    FaceInfo fi = faces.Get(i);
                    faceSb.AppendLine("Persoon " + (i + 1));
                    faceSb.AppendLine(fi == null ? "  geen gezicht gevonden" : fi.Text);
                }
            }
            bodyText.Text = count == 0 ? "Niemand in beeld. Ga op 1 tot 4 m van de Kinect staan." : sb.ToString().TrimEnd();
            if (faces != null) faceText.Text = On(chkFace) ? (faceSb.Length == 0 ? "Niemand in beeld." : faceSb.ToString().TrimEnd()) : "Uitgeschakeld.";

            if (On(chkCoords) && first != null)
            {
                StringBuilder c = new StringBuilder("gewricht          x       y       z    status\n");
                foreach (KeyValuePair<JointType, Joint> kv in first.Joints)
                    c.AppendLine(kv.Key.ToString().PadRight(15) + F(kv.Value.Position.X, "+0.000;-0.000").PadLeft(8) + F(kv.Value.Position.Y, "+0.000;-0.000").PadLeft(8)
                        + F(kv.Value.Position.Z, "0.000").PadLeft(8) + "  " + kv.Value.TrackingState);
                coordText.Text = c.ToString().TrimEnd();
            }
            else coordText.Text = On(chkCoords) ? "Niemand in beeld." : "";

            double db = audioLevel > 0 ? 20 * Math.Log10(audioLevel) : -90;
            string speaker = "niemand herkend";
            for (int i = 0; i < bodies.Length; i++)
                if (bodies[i] != null && bodies[i].IsTracked && bodies[i].TrackingId == speakingId && speakingId != 0) speaker = "persoon " + (i + 1);
            audioText.Text = "richting   " + F(beamAngle * 180 / Math.PI, "+0;-0") + "°   (zekerheid " + F(beamConfidence * 100, "0") + " %)\n"
                + "volume     " + F(db, "0") + " dB\nspreker    " + speaker;
            levelBar.Width = Math.Max(2, Math.Min(1.0, (db + 60) / 60) * 300);
        }

        void UpdateFps()
        {
            fpsText = string.Format("kleur {0} · diepte {1} · infrarood {2} · lang IR {3} · lichaamsindex {4} · lichaam {5} fps · geluid {6}/s",
                nColor, nDepth, nIr, nLongIr, nIndex, nBody, nAudio);
            nColor = nDepth = nIr = nLongIr = nIndex = nBody = nAudio = 0;
            if (sensor == null) return;
            StringBuilder sb = new StringBuilder();
            sb.AppendLine(sensor.IsAvailable ? "Kinect verbonden" : "Kinect niet verbonden: controleer stroom, adapter en USB 3-poort");
            if (sensor.IsAvailable && !string.IsNullOrEmpty(sensor.UniqueKinectId)) sb.AppendLine("ID " + sensor.UniqueKinectId);
            sb.AppendLine(fpsText);
            if (floor.W != 0)
                sb.AppendLine("Vloer gevonden: camera " + F(floor.W, "0.00") + " m boven de vloer, gekanteld " + F(Math.Atan2(floor.Z, floor.Y) * 180 / Math.PI, "+0.0;-0.0") + "°");
            else sb.AppendLine("Vloer: (nog) niet gevonden");
            sb.Append("Betrouwbare diepte: " + F(depthMinReliable / 1000.0, "0.0") + " – " + F(depthMaxReliable / 1000.0, "0.0") + " m");
            statusText.Text = sb.ToString();
        }

        // ─── Recording ──────────────────────────────────────────────────────
        void ToggleLog()
        {
            if (On(chkLog))
            {
                string path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
                    "KinectLog_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".csv");
                log = new StreamWriter(path, false, Encoding.UTF8);
                log.WriteLine("time_s,person,tracking_id,joint,x,y,z,state,hand_left,hand_right");
                logStart = DateTime.Now;
                logText.Text = "Schrijft naar " + path;
            }
            else { StopLog(); logText.Text = "Gestopt."; }
        }

        void WriteLog()
        {
            if (log == null) return;
            string t = F((DateTime.Now - logStart).TotalSeconds, "0.000");
            for (int i = 0; i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b == null || !b.IsTracked) continue;
                foreach (KeyValuePair<JointType, Joint> kv in b.Joints)
                    log.WriteLine(string.Join(",", new string[] { t, (i + 1).ToString(), b.TrackingId.ToString(), kv.Key.ToString(),
                        F(kv.Value.Position.X, "0.0000"), F(kv.Value.Position.Y, "0.0000"), F(kv.Value.Position.Z, "0.0000"),
                        kv.Value.TrackingState.ToString(), b.HandLeftState.ToString(), b.HandRightState.ToString() }));
            }
        }

        void StopLog()
        {
            if (log == null) return;
            log.Dispose();
            log = null;
        }

        void SaveScreenshot()
        {
            int w = (int)viewGrid.Width, h = (int)viewGrid.Height;
            DrawingVisual dv = new DrawingVisual();
            using (DrawingContext dc = dv.RenderOpen()) dc.DrawRectangle(new VisualBrush(viewGrid), null, new Rect(0, 0, w, h));
            RenderTargetBitmap rtb = new RenderTargetBitmap(w, h, 96, 96, PixelFormats.Pbgra32);
            rtb.Render(dv);
            PngBitmapEncoder png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(rtb));
            string path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                "Kinect_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".png");
            using (FileStream fs = File.Create(path)) png.Save(fs);
            logText.Text = "Screenshot opgeslagen: " + path;
        }

        // ─── View switching ─────────────────────────────────────────────────
        void SetView(ViewMode v)
        {
            view = v;
            bool big = ColorSpace;
            viewGrid.Width = overlay.Width = big ? CW : DW;
            viewGrid.Height = overlay.Height = big ? CH : DH;
            if (v == ViewMode.Color) image.Source = colorBitmap;
            else if (v == ViewMode.GreenScreen) image.Source = greenBitmap;
            else if (v == ViewMode.None) image.Source = null;
            else image.Source = smallBitmap;
            overlay.Children.Clear();
        }

        // ─── Building the window ────────────────────────────────────────────
        void BuildUi()
        {
            Grid root = new Grid();
            root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(380) });

            viewGrid = new Grid { Background = Brushes.Black, ClipToBounds = true };
            image = new Image { Stretch = Stretch.Fill, RenderTransformOrigin = new Point(0.5, 0.5) };
            overlay = new Canvas { IsHitTestVisible = false };
            viewGrid.Children.Add(image);
            viewGrid.Children.Add(overlay);
            root.Children.Add(new Viewbox { Stretch = Stretch.Uniform, Child = viewGrid, Margin = new Thickness(14) });

            StackPanel p = new StackPanel { Margin = new Thickness(16, 12, 16, 16) };
            ScrollViewer scroll = new ScrollViewer { Content = p, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Background = Panel };
            Grid.SetColumn(scroll, 1);
            root.Children.Add(scroll);
            Content = root;

            p.Children.Add(new TextBlock { Text = "Kinect v2 Explorer", FontSize = 20, FontWeight = FontWeights.Bold, Foreground = Fg });
            statusText = Info(p, "Kinect wordt gestart…");

            Header(p, "Beeld");
            Radio(p, "Kleur (1920 × 1080)", ViewMode.Color, true);
            Radio(p, "Diepte (512 × 424)", ViewMode.Depth, false);
            Radio(p, "Infrarood (werkt in het donker)", ViewMode.Infrared, false);
            Radio(p, "Infrarood, lange belichting", ViewMode.LongInfrared, false);
            Radio(p, "Lichaamsindex (wie is persoon 1–6)", ViewMode.BodyIndex, false);
            Radio(p, "Groen scherm (enkel personen)", ViewMode.GreenScreen, false);
            Radio(p, "Geen beeld (alleen skelet)", ViewMode.None, false);
            chkMirror = Check(p, "Spiegelen (links ↔ rechts)", false);
            chkMirror.Checked += delegate { image.RenderTransform = new ScaleTransform(-1, 1); };
            chkMirror.Unchecked += delegate { image.RenderTransform = Transform.Identity; };
            chkHeat = Check(p, "Diepte in kleur (rood = dichtbij)", true);
            sldMin = SliderRow(p, "Diepte vanaf (mm)", 0, 8000, 500);
            sldMax = SliderRow(p, "Diepte tot (mm)", 500, 8000, 4500);
            sldGain = SliderRow(p, "Infrarood helderheid", 1, 40, 8);

            Header(p, "Bovenop het beeld");
            chkSkeleton = Check(p, "Skelet (25 gewrichten, tot 6 personen)", true);
            chkJointNames = Check(p, "Namen van de gewrichten", false);
            chkHands = Check(p, "Handen: open (groen), dicht (rood), lasso (blauw)", true);
            chkHandConfidence = Check(p, "Handstatus als tekst, met zekerheid", false);
            chkOrientation = Check(p, "Richting van de gewrichten (assen)", false);
            chkLean = Check(p, "Leunen (pijl vanaf de schouders)", false);
            chkClipped = Check(p, "Waarschuwing als iemand buiten beeld valt", true);
            chkFace = Check(p, "Gezicht (kader en 5 punten)", true);
            chkAudio = Check(p, "Geluidsrichting en wie spreekt", true);

            Header(p, "Personen");
            bodyText = Info(p, "", true);

            Header(p, "Gewrichten van de eerste persoon");
            chkCoords = Check(p, "Toon alle coördinaten (meter, vanuit de Kinect)", false);
            coordText = Info(p, "", true);

            Header(p, "Gezicht");
            faceText = Info(p, "", true);

            Header(p, "Geluid (microfoonrij)");
            audioText = Info(p, "", true);
            levelBar = new Rectangle { Height = 6, Width = 2, Fill = Accent, HorizontalAlignment = HorizontalAlignment.Left, Margin = new Thickness(0, 4, 0, 0) };
            p.Children.Add(levelBar);

            Header(p, "Opnemen");
            Button shot = new Button { Content = "Screenshot naar bureaublad", Padding = new Thickness(10, 5, 10, 5), Margin = new Thickness(0, 4, 0, 6), HorizontalAlignment = HorizontalAlignment.Left };
            shot.Click += delegate { SaveScreenshot(); };
            p.Children.Add(shot);
            chkLog = Check(p, "Gewrichten opslaan als CSV (map Documenten)", false);
            chkLog.Checked += delegate { ToggleLog(); };
            chkLog.Unchecked += delegate { ToggleLog(); };
            logText = Info(p, "");
        }

        void Header(StackPanel p, string text)
        {
            p.Children.Add(new TextBlock { Text = text.ToUpper(), FontSize = 11, FontWeight = FontWeights.Bold, Foreground = Accent, Margin = new Thickness(0, 16, 0, 6) });
        }

        TextBlock Info(StackPanel p, string text, bool mono = false)
        {
            TextBlock t = new TextBlock { Text = text, Foreground = mono ? Fg : Dim, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 0), FontSize = 12 };
            if (mono) t.FontFamily = new FontFamily("Consolas");
            p.Children.Add(t);
            return t;
        }

        void Radio(StackPanel p, string text, ViewMode mode, bool isChecked)
        {
            RadioButton r = new RadioButton { Content = text, GroupName = "view", IsChecked = isChecked, Foreground = Fg, Margin = new Thickness(0, 2, 0, 2) };
            r.Checked += delegate { SetView(mode); };
            p.Children.Add(r);
        }

        CheckBox Check(StackPanel p, string text, bool isChecked)
        {
            CheckBox c = new CheckBox { Content = text, IsChecked = isChecked, Foreground = Fg, Margin = new Thickness(0, 2, 0, 2) };
            p.Children.Add(c);
            return c;
        }

        Slider SliderRow(StackPanel p, string label, double min, double max, double value)
        {
            TextBlock t = new TextBlock { Foreground = Dim, FontSize = 12, Margin = new Thickness(0, 6, 0, 0) };
            Slider s = new Slider { Minimum = min, Maximum = max, Value = value };
            s.ValueChanged += delegate { t.Text = label + ": " + Math.Round(s.Value); };
            t.Text = label + ": " + Math.Round(value);
            p.Children.Add(t);
            p.Children.Add(s);
            return s;
        }
    }
}
