// Kinect Touch Wall: draw with your fingers on a wall or table, seen by a Kinect v2.
// Left: the drawing (the "wall"). Right: the Kinect's view, the steps and the settings (H hides it, F11 = full screen).
// 1. Capture the empty wall: the Kinect measures the wall as a flat plane (distance, angle, flatness).
// 2. Click the 4 corners of your drawing area in the Kinect's colour image; they are put onto the wall in the
//    depth image. 3. Draw: only a finger that touches the wall draws; a finger just above it is only shown.
// Built with build.bat (the C# 5 compiler that comes with Windows) against the Kinect SDK 2.0.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Microsoft.Kinect;

namespace KinectTouchWall
{
    public class MainWindow : Window
    {
        const int W = TouchDetector.W, H = TouchDetector.H, N = TouchDetector.N;
        const int CW = 1920, CH = 1080, PW = CW / 2, PH = CH / 2;   // colour camera, and its half-size view
        const double DW = 1600, DH = 900;   // drawing size (units), scaled to fit any window

        // ─── Kinect ─────────────────────────────────────────────────────────
        KinectSensor sensor;
        DepthFrameReader depthReader;
        InfraredFrameReader irReader;
        ColorFrameReader colorReader;
        readonly ushort[] depth = new ushort[N], ir = new ushort[N];
        readonly TouchDetector detector = new TouchDetector();
        int nDepth, depthFps;
        double processMs;

        // ─── Corners: clicked in the colour image, mapped onto the wall in the depth image ─
        static readonly string[] CornerNames = { "LINKERBOVENHOEK", "RECHTERBOVENHOEK", "RECHTERONDERHOEK", "LINKERONDERHOEK" };
        static readonly double[][] UnitCorners = { new double[] { 0, 0 }, new double[] { 1, 0 }, new double[] { 1, 1 }, new double[] { 0, 1 } };
        double[][] quad;                 // corners in the depth image
        double[] homography;             // depth image → drawing (0..1)
        bool picking;                    // clicking corners in the colour image
        readonly List<Point> clicks = new List<Point>();   // colour pixels (1920 × 1080)
        byte[] colorRaw;
        readonly byte[] colorPixels = new byte[PW * PH * 4];
        readonly WriteableBitmap colorBitmap = new WriteableBitmap(PW, PH, 96, 96, PixelFormats.Bgra32, null);
        DateTime lastColor = DateTime.MinValue;
        DateTime surfaceCountdownEnd = DateTime.MinValue;

        // ─── Drawing ────────────────────────────────────────────────────────
        static readonly Color[] Palette = {
            Color.FromRgb(0xFF, 0x6B, 0x5B), Color.FromRgb(0x4F, 0xC3, 0xF7), Color.FromRgb(0xFF, 0xD5, 0x4F),
            Color.FromRgb(0x81, 0xC7, 0x84), Color.FromRgb(0xBA, 0x68, 0xC8), Color.FromRgb(0xFF, 0xB7, 0x4D) };
        static readonly Brush HoverBrush = new SolidColorBrush(Color.FromArgb(170, 255, 213, 79));
        readonly Dictionary<int, Polyline> strokes = new Dictionary<int, Polyline>();
        Grid drawingRoot;
        Border drawingFrame;
        Viewbox drawingBox;
        Canvas strokesCanvas, targetsCanvas, cursorsCanvas;
        TextBlock drawingHint;
        Window wallWindow;

        // target test: 3 × 3 targets, how far off each tap lands
        readonly List<Point> targets = new List<Point>();
        readonly List<Ellipse> targetDots = new List<Ellipse>();
        readonly List<double> errors = new List<double>();

        // ─── UI ─────────────────────────────────────────────────────────────
        static readonly Brush Bg = new SolidColorBrush(Color.FromRgb(0x15, 0x15, 0x1A));
        static readonly Brush PanelBg = new SolidColorBrush(Color.FromRgb(0x1E, 0x1E, 0x25));
        static readonly Brush Fg = new SolidColorBrush(Color.FromRgb(0xE8, 0xE6, 0xE0));
        static readonly Brush Dim = new SolidColorBrush(Color.FromRgb(0x9A, 0x98, 0x92));
        static readonly Brush Accent = new SolidColorBrush(Color.FromRgb(0xE0, 0x5A, 0x4F));
        ColumnDefinition panelColumn;
        ScrollViewer panelScroll;
        Grid previewGrid;
        Image previewImage;
        Canvas previewOverlay;
        WriteableBitmap previewBitmap = new WriteableBitmap(W, H, 96, 96, PixelFormats.Bgra32, null);
        readonly byte[] previewPixels = new byte[N * 4];
        TextBlock statusText, stepText, targetText, infoText;
        RadioButton rbDiff, rbDepth, rbIr;
        CheckBox chkMirror, chkHover, chkColors, chkTargets;
        Slider sldTouchMin, sldContact, sldFinger, sldHoverMax, sldMinSize, sldBrush, sldWidth;

        public MainWindow()
        {
            Title = "Kinect Touch Wall";
            Width = 1600; Height = 950;
            Background = Bg;
            BuildUi();
            Loaded += delegate { StartKinect(); };
            Closing += delegate { StopKinect(); if (wallWindow != null) wallWindow.Close(); };
            PreviewKeyDown += OnKey;
            DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            timer.Tick += delegate { depthFps = nDepth; nDepth = 0; UpdateStatus(); };
            timer.Start();
            DispatcherTimer fast = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
            fast.Tick += delegate { UpdateSteps(); };
            fast.Start();
        }

        // ─── Kinect start / stop ────────────────────────────────────────────
        void StartKinect()
        {
            try { sensor = KinectSensor.GetDefault(); }
            catch (Exception ex) { statusText.Text = "Kinect-runtime niet gevonden. Is het Kinect for Windows SDK 2.0 geïnstalleerd?\n" + ex.Message; return; }
            depthReader = sensor.DepthFrameSource.OpenReader();
            depthReader.FrameArrived += OnDepth;
            irReader = sensor.InfraredFrameSource.OpenReader();
            irReader.FrameArrived += OnInfrared;
            colorReader = sensor.ColorFrameSource.OpenReader();
            colorReader.FrameArrived += OnColor;
            sensor.IsAvailableChanged += delegate { UpdateStatus(); };
            sensor.Open();
            UpdateStatus();
        }

        void StopKinect()
        {
            if (depthReader != null) depthReader.Dispose();
            if (irReader != null) irReader.Dispose();
            if (colorReader != null) colorReader.Dispose();
            if (sensor != null) sensor.Close();
        }

        void OnInfrared(object s, InfraredFrameArrivedEventArgs e)
        {
            using (InfraredFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null || rbIr.IsChecked != true) return;
                f.CopyFrameDataToArray(ir);
            }
        }

        // the colour image is only read while you click the corners (it is big: 1920 × 1080)
        void OnColor(object s, ColorFrameArrivedEventArgs e)
        {
            using (ColorFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null || !picking || (DateTime.Now - lastColor).TotalMilliseconds < 80) return;
                lastColor = DateTime.Now;
                if (colorRaw == null) colorRaw = new byte[CW * CH * 4];
                f.CopyConvertedFrameDataToArray(colorRaw, ColorImageFormat.Bgra);
            }
            for (int y = 0; y < PH; y++)
                for (int x = 0; x < PW; x++)
                {
                    int src = ((2 * y) * CW + 2 * x) * 4, dst = (y * PW + x) * 4;
                    colorPixels[dst] = colorRaw[src]; colorPixels[dst + 1] = colorRaw[src + 1];
                    colorPixels[dst + 2] = colorRaw[src + 2]; colorPixels[dst + 3] = 255;
                }
            colorBitmap.WritePixels(new Int32Rect(0, 0, PW, PH), colorPixels, PW * 4, 0);
        }

        void OnDepth(object s, DepthFrameArrivedEventArgs e)
        {
            using (DepthFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                f.CopyFrameDataToArray(depth);
            }
            nDepth++;
            if (detector.Capturing)
            {
                if (detector.AddCaptureFrame(depth)) { ClearDrawing(); UpdateStatus(); }   // with corners: fitted inside them
            }
            else
            {
                DateTime t0 = DateTime.Now;
                detector.TouchMin = (int)sldTouchMin.Value;
                detector.ContactMax = Math.Max(detector.TouchMin + 1, (int)sldContact.Value);
                detector.FingerMax = Math.Max(detector.ContactMax + 5, (int)sldFinger.Value);
                detector.HoverMax = Math.Max(detector.FingerMax + 5, (int)sldHoverMax.Value);
                detector.MinSize = (int)sldMinSize.Value;
                detector.Process(depth);
                processMs += ((DateTime.Now - t0).TotalMilliseconds - processMs) * 0.1;
                UpdateDrawing();
            }
            RenderPreview();
        }

        // ─── Wall ───────────────────────────────────────────────────────────
        void CaptureSurface()
        {
            if (sensor == null) return;
            picking = false; ShowPreview(false);
            // the Kinect's own lens table: turns depth pixels into exact 3D points
            // (the table gives, per depth pixel, x/z and y/z of its ray; it is only available once the Kinect
            // has sent its calibration, so before that TouchDetector keeps a generic lens model)
            PointF[] table = sensor.CoordinateMapper.GetDepthFrameToCameraSpaceTable();
            if (table != null && table.Length == N)
            {
                float[] x = new float[N], y = new float[N];
                for (int i = 0; i < N; i++) { x[i] = table[i].X; y[i] = table[i].Y; }
                detector.SetTable(x, y);
            }
            surfaceCountdownEnd = DateTime.Now.AddSeconds(3);   // time to take your hands away
            DispatcherTimer t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            t.Tick += delegate { t.Stop(); surfaceCountdownEnd = DateTime.MinValue; detector.BeginCapture(); };
            t.Start();
        }

        // ─── Corners in the colour image ────────────────────────────────────
        void StartCorners()
        {
            if (!detector.HasSurface) { MessageBox.Show("Leg eerst de muur vast (stap 1)."); return; }
            clicks.Clear();
            picking = true;
            ShowPreview(true);
            ClearDrawing();
        }

        void ClearCorners()
        {
            picking = false; ShowPreview(false);
            clicks.Clear();
            quad = null; homography = null;
            detector.SetQuad(null);
            ClearDrawing();
        }

        void ShowPreview(bool color)
        {
            previewGrid.Width = color ? PW : W;
            previewGrid.Height = color ? PH : H;
            previewImage.Source = color ? (ImageSource)colorBitmap : previewBitmap;
            previewGrid.Cursor = color ? Cursors.Cross : null;
        }

        // left click = next corner, right click = undo the last one
        void OnPreviewClick(object s, MouseButtonEventArgs e)
        {
            if (!picking) return;
            if (e.ChangedButton == MouseButton.Right) { if (clicks.Count > 0) clicks.RemoveAt(clicks.Count - 1); return; }
            if (e.ChangedButton != MouseButton.Left) return;
            Point p = e.GetPosition(previewGrid);
            double x = chkMirror.IsChecked == true ? PW - p.X : p.X;
            clicks.Add(new Point(x * 2, p.Y * 2));
            if (clicks.Count == 4) FinishCorners();
        }

        // the wall's depth (without holes) tells the Kinect where each colour pixel lies in the depth image
        void FinishCorners()
        {
            DepthSpacePoint[] map = new DepthSpacePoint[CW * CH];
            sensor.CoordinateMapper.MapColorFrameToDepthSpace(detector.WallDepth(), map);
            double[][] q = new double[4][];
            for (int k = 0; k < 4; k++)
            {
                q[k] = NearestDepth(map, (int)clicks[k].X, (int)clicks[k].Y);
                if (q[k] == null)
                {
                    MessageBox.Show("De " + CornerNames[k].ToLower() + " valt buiten het dieptebeeld (de kleurcamera ziet breder). Klik binnen het deel dat de dieptecamera ook ziet.");
                    clicks.RemoveRange(k, clicks.Count - k);
                    return;
                }
            }
            double[] h = Homography.Solve(q, UnitCorners);
            if (h == null) { MessageBox.Show("De 4 hoeken liggen op één lijn. Klik ze opnieuw."); clicks.Clear(); return; }
            quad = q; homography = h;
            detector.SetQuad(q);
            picking = false;
            ShowPreview(false);
            ClearDrawing();
            System.Media.SystemSounds.Asterisk.Play();
        }

        static double[] NearestDepth(DepthSpacePoint[] map, int cx, int cy)
        {
            for (int r = 0; r <= 12; r++)
                for (int dy = -r; dy <= r; dy++)
                    for (int dx = -r; dx <= r; dx++)
                    {
                        if (Math.Max(Math.Abs(dx), Math.Abs(dy)) != r) continue;
                        int x = cx + dx, y = cy + dy;
                        if (x < 0 || y < 0 || x >= CW || y >= CH) continue;
                        DepthSpacePoint d = map[y * CW + x];
                        if (!float.IsInfinity(d.X) && !float.IsInfinity(d.Y) && d.X >= 0 && d.X < W && d.Y >= 0 && d.Y < H)
                            return new double[] { d.X, d.Y };
                    }
            return null;
        }

        bool ToDrawing(double u, double v, out Point p)
        {
            double x, y;
            if (homography != null) Homography.Map(homography, u, v, out x, out y);
            else { x = u / W; y = v / H; if (chkMirror.IsChecked == true) x = 1 - x; }
            p = new Point(x * DW, y * DH);
            return x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05;
        }

        // ─── Drawing: only fingers that touch the wall draw ─────────────────
        Brush BrushFor(int id)
        {
            return new SolidColorBrush(chkColors.IsChecked == true ? Palette[id % Palette.Length] : Color.FromRgb(0xF4, 0xF1, 0xE8));
        }

        void UpdateDrawing()
        {
            cursorsCanvas.Children.Clear();
            double size = sldBrush.Value;
            HashSet<int> drawing = new HashSet<int>();
            foreach (Touch t in detector.Touches)
            {
                Point p;
                if (!ToDrawing(t.U, t.V, out p)) continue;
                bool touching = t.Down && t.DownFrames >= 2;   // one-frame flickers never draw
                if (!touching)
                {
                    // a finger seen above the wall: only a ring, no line
                    if (chkHover.IsChecked == true && t.Missing == 0 && t.Age >= 2) AddRing(cursorsCanvas, p, size / 2 + 12, HoverBrush, 3);
                    continue;
                }
                drawing.Add(t.Id);
                if (!picking)
                {
                    Polyline line;
                    if (!strokes.TryGetValue(t.Id, out line))
                    {
                        line = new Polyline { Stroke = BrushFor(t.Id), StrokeThickness = size, StrokeLineJoin = PenLineJoin.Round,
                            StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round };
                        line.Points.Add(p);
                        strokesCanvas.Children.Add(line);
                        strokes[t.Id] = line;
                        AddDot(strokesCanvas, p, size / 2, BrushFor(t.Id));   // a tap shows too, not only a stroke
                        OnTouchDown(p);
                    }
                    else
                    {
                        Point last = line.Points[line.Points.Count - 1];
                        if ((last - p).Length > 1.5) line.Points.Add(p);
                    }
                }
                if (t.Missing == 0) AddRing(cursorsCanvas, p, size / 2 + 8, Brushes.White, 3);
            }
            // a finger that lifts off ends its line; touching again starts a new one
            List<int> ended = new List<int>();
            foreach (int id in strokes.Keys) if (!drawing.Contains(id)) ended.Add(id);
            foreach (int id in ended) strokes.Remove(id);

            if (chkHover.IsChecked == true)
                foreach (Blob h in detector.Hovers)
                {
                    Point p;
                    if (ToDrawing(h.U, h.V, out p)) AddRing(cursorsCanvas, p, 26, HoverBrush, 3);
                }
            if (picking)   // show the drawing area's corners, so they can be seen on a projection
                for (int k = 0; k < 4; k++)
                {
                    double x = UnitCorners[k][0] * DW, y = UnitCorners[k][1] * DH, sx = k == 1 || k == 2 ? -1 : 1, sy = k >= 2 ? -1 : 1;
                    Brush b = k == clicks.Count ? Accent : Brushes.White;
                    AddLine(cursorsCanvas, new Point(x, y + sy * 4), new Point(x + sx * 90, y + sy * 4), b, 8);
                    AddLine(cursorsCanvas, new Point(x + sx * 4, y), new Point(x + sx * 4, y + sy * 90), b, 8);
                }
        }

        void OnTouchDown(Point p)
        {
            if (chkTargets.IsChecked != true || targets.Count == 0) return;
            int best = -1;
            double bd = double.MaxValue;
            for (int i = 0; i < targets.Count; i++) { double d = (targets[i] - p).Length; if (d < bd) { bd = d; best = i; } }
            if (bd > 220) return;   // not aimed at a target
            targetDots[best].Fill = new SolidColorBrush(Color.FromArgb(160, 95, 211, 106));
            errors.Add(bd);
            double sum = 0;
            foreach (double e in errors) sum += e;
            double cmPerUnit = sldWidth.Value / DW;
            targetText.Text = string.Format(CultureInfo.InvariantCulture,
                "Laatste tik: {0:0} eenheden naast het doel ≈ {1:0.0} cm\nGemiddeld over {2} tikken: ≈ {3:0.0} cm{4}",
                bd, bd * cmPerUnit, errors.Count, sum / errors.Count * cmPerUnit,
                homography == null ? "\n(Klik eerst de 4 hoeken aan, anders zegt dit weinig.)" : "");
        }

        void ClearDrawing()
        {
            strokesCanvas.Children.Clear();
            strokes.Clear();
            errors.Clear();
            foreach (Ellipse e in targetDots) e.Fill = Brushes.Transparent;
            if (targetText != null) targetText.Text = "";
        }

        void BuildTargets()
        {
            targetsCanvas.Children.Clear();
            targets.Clear(); targetDots.Clear();
            if (chkTargets.IsChecked != true) return;
            foreach (double fy in new[] { 0.15, 0.5, 0.85 })
                foreach (double fx in new[] { 0.12, 0.5, 0.88 })
                {
                    Point c = new Point(fx * DW, fy * DH);
                    targets.Add(c);
                    Ellipse dot = AddRing(targetsCanvas, c, 34, new SolidColorBrush(Color.FromArgb(200, 224, 90, 79)), 3);
                    dot.Fill = Brushes.Transparent;
                    targetDots.Add(dot);
                    AddLine(targetsCanvas, new Point(c.X - 14, c.Y), new Point(c.X + 14, c.Y), Accent, 2);
                    AddLine(targetsCanvas, new Point(c.X, c.Y - 14), new Point(c.X, c.Y + 14), Accent, 2);
                }
        }

        // ─── Kinect view ────────────────────────────────────────────────────
        void RenderPreview()
        {
            bool mirror = chkMirror.IsChecked == true;
            previewOverlay.Children.Clear();
            if (picking)   // the colour image with the corners clicked so far
            {
                Func<double, double> CX = x => mirror ? PW - x / 2 : x / 2;
                for (int k = 0; k < clicks.Count; k++)
                {
                    Point a = new Point(CX(clicks[k].X), clicks[k].Y / 2);
                    AddDot(previewOverlay, a, 7, Brushes.LimeGreen);
                    AddText(previewOverlay, (k + 1).ToString(), a.X + 9, a.Y - 20, Brushes.LimeGreen);
                    if (k > 0) AddLine(previewOverlay, new Point(CX(clicks[k - 1].X), clicks[k - 1].Y / 2), a, Brushes.LimeGreen, 2);
                    if (k == 3) AddLine(previewOverlay, a, new Point(CX(clicks[0].X), clicks[0].Y / 2), Brushes.LimeGreen, 2);
                }
                if (clicks.Count < 4)
                    AddText(previewOverlay, "Klik de " + CornerNames[clicks.Count] + " (rechtsklik = ongedaan maken)", 12, 10, Brushes.White, 20);
                return;
            }

            bool diff = rbDiff.IsChecked == true, irView = rbIr.IsChecked == true;
            byte[] c = detector.Class;
            for (int i = 0; i < N; i++)
            {
                int o = i * 4, d = depth[i];
                byte r, g, b;
                if (irView) { r = g = b = (byte)(Math.Sqrt(Math.Min(1.0, ir[i] / 65535.0 * 8)) * 255); }
                else
                {
                    byte grey = d == 0 ? (byte)0 : (byte)(220 - Math.Min(190, Math.Max(0, (d - 500) / 20)));
                    r = g = b = grey;
                    if (d == 0) { r = 50; g = 0; b = 60; }   // no measurement
                    if (diff && detector.HasSurface && !detector.Capturing)
                    {
                        if (c[i] == 2)   // finger pixels: red right on the wall, orange a bit above it
                        {
                            if (detector.Height[i] <= detector.ContactMax) { r = 255; g = 50; b = 40; }
                            else { r = 255; g = 140; b = 40; }
                        }
                        else if (c[i] == 1) { r = 255; g = 220; b = 60; }
                        else if (c[i] == 3 && d != 0) { r = (byte)(grey / 4); g = (byte)(grey / 4); b = (byte)(grey / 3); }
                    }
                }
                previewPixels[o] = b; previewPixels[o + 1] = g; previewPixels[o + 2] = r; previewPixels[o + 3] = 255;
            }
            previewBitmap.WritePixels(new Int32Rect(0, 0, W, H), previewPixels, W * 4, 0);

            Func<double, double> X = u => mirror ? W - u : u;
            if (quad != null)
                for (int k = 0; k < 4; k++)
                    AddLine(previewOverlay, new Point(X(quad[k][0]), quad[k][1]), new Point(X(quad[(k + 1) % 4][0]), quad[(k + 1) % 4][1]), Brushes.LimeGreen, 2);
            foreach (Touch t in detector.Touches)
            {
                if (t.Age < 2) continue;
                bool touching = t.Down && t.DownFrames >= 2;
                AddRing(previewOverlay, new Point(X(t.U), t.V), 9, touching ? Brushes.White : Brushes.Gold, 2);
                AddText(previewOverlay, string.Format(CultureInfo.InvariantCulture, "{0} · {1:0} mm{2}", t.Id, t.Low, touching ? " raakt" : ""),
                    X(t.U) + 10, t.V - 16, touching ? Brushes.White : Brushes.Gold, 13);
            }
            if (chkHover.IsChecked == true)
                foreach (Blob h in detector.Hovers) AddRing(previewOverlay, new Point(X(h.U), h.V), 14, Brushes.Gold, 2);
        }

        // ─── Text ───────────────────────────────────────────────────────────
        void UpdateStatus()
        {
            if (sensor == null) return;
            string s = sensor.IsAvailable ? "Kinect verbonden" : "Kinect niet verbonden: controleer stroom, adapter en USB 3-poort";
            s += string.Format(CultureInfo.InvariantCulture, "\ndiepte {0} fps · verwerking {1:0.0} ms", depthFps, processMs);
            if (detector.HasSurface)
                s += string.Format(CultureInfo.InvariantCulture, "\nmuur op {0:0.00} m · {1:0}° schuin · vlak tot {2:0.0} mm\nruis {3:0.0} mm · {4:0}% van het vlak bruikbaar",
                    detector.SurfaceDistance / 1000, detector.PlaneTilt, detector.PlaneRms, detector.SurfaceNoise, detector.SurfaceCoverage * 100);
            else s += "\nmuur nog niet vastgelegd";
            s += homography != null ? "\n4 hoeken ingesteld" : "\ngeen hoeken (hele beeld = hele tekenvlak)";
            int seen = 0, touching = 0;
            foreach (Touch t in detector.Touches) { if (t.Age < 2) continue; seen++; if (t.Down && t.DownFrames >= 2) touching++; }
            s += "\nvingers gezien: " + seen + " · raken de muur: " + touching;
            statusText.Text = s;
        }

        void UpdateSteps()
        {
            string step;
            if (sensor == null || !sensor.IsAvailable) step = "Sluit de Kinect aan.";
            else if (surfaceCountdownEnd > DateTime.Now)
                step = "Haal je handen en armen uit beeld… " + Math.Ceiling((surfaceCountdownEnd - DateTime.Now).TotalSeconds);
            else if (detector.Capturing) step = string.Format("Muur vastleggen… {0:0}%", detector.CaptureProgress * 100);
            else if (!detector.HasSurface)
                step = "Stap 1. Richt de Kinect op de muur, 0,8 tot 1,5 m ver, liefst schuin van boven.\nKlik \"1. Muur vastleggen\" (S).";
            else if (picking)
                step = "Stap 2. Klik in het kleurbeeld rechts de " + CornerNames[Math.Min(3, clicks.Count)] + " van je tekenvlak (" + (clicks.Count + 1) + "/4).";
            else step = homography == null
                ? "Stap 2. Klik \"2. Hoeken aanklikken\" (K) om het tekenvlak op je muur te zetten. Of teken meteen op het hele beeld."
                : "Teken met je vingers! Alleen een vinger die de muur raakt tekent (wit). Geel = vinger gezien, raakt niet.";
            stepText.Text = step;
            drawingHint.Visibility = detector.HasSurface && !picking ? Visibility.Collapsed : Visibility.Visible;
            drawingHint.Text = step;
            UpdateStatus();
        }

        // ─── Keys, panel, full screen, screenshot, separate window ──────────
        void OnKey(object s, KeyEventArgs e)
        {
            if (e.Key == Key.C) ClearDrawing();
            else if (e.Key == Key.S) CaptureSurface();
            else if (e.Key == Key.K) StartCorners();
            else if (e.Key == Key.F) OpenWallWindow();
            else if (e.Key == Key.H) TogglePanel();
            else if (e.Key == Key.F11) ToggleFullscreen(this);
            else if (e.Key == Key.Escape && picking) { picking = false; ShowPreview(false); }
            else if (e.Key == Key.Escape && WindowStyle == WindowStyle.None) ToggleFullscreen(this);
            else return;
            e.Handled = true;
        }

        // hide the panel: only the drawing is left, filling the window
        void TogglePanel()
        {
            bool hide = panelColumn.Width.Value > 0;
            panelColumn.Width = new GridLength(hide ? 0 : 400);
            panelScroll.Visibility = hide ? Visibility.Collapsed : Visibility.Visible;
            drawingBox.Margin = new Thickness(hide ? 0 : 14);
            drawingFrame.BorderThickness = new Thickness(hide ? 0 : 1);
        }

        void OpenWallWindow()
        {
            if (wallWindow != null) { wallWindow.Activate(); return; }
            Rectangle mirror = new Rectangle { Width = DW, Height = DH, Fill = new VisualBrush(drawingRoot) };
            Window w = new Window { Title = "Tekenmuur (F11 = volledig scherm)", Background = Brushes.Black, Width = 1000, Height = 600,
                Content = new Viewbox { Child = mirror } };
            KeyEventHandler toggle = delegate(object o, KeyEventArgs e)
            {
                if (e.Key == Key.F11 || e.Key == Key.F) ToggleFullscreen(w);
                else if (e.Key == Key.Escape && w.WindowStyle == WindowStyle.None) ToggleFullscreen(w);
                else OnKey(o, e);
            };
            w.KeyDown += toggle;
            w.MouseDoubleClick += delegate { ToggleFullscreen(w); };
            w.Closed += delegate { wallWindow = null; };
            wallWindow = w;
            w.Show();
        }

        static void ToggleFullscreen(Window w)
        {
            if (w.WindowStyle == WindowStyle.None) { w.WindowStyle = WindowStyle.SingleBorderWindow; w.WindowState = WindowState.Normal; }
            else { w.WindowStyle = WindowStyle.None; w.WindowState = WindowState.Normal; w.WindowState = WindowState.Maximized; }
        }

        void SaveScreenshot()
        {
            DrawingVisual dv = new DrawingVisual();
            using (DrawingContext dc = dv.RenderOpen()) dc.DrawRectangle(new VisualBrush(drawingRoot), null, new Rect(0, 0, DW, DH));
            RenderTargetBitmap rtb = new RenderTargetBitmap((int)DW, (int)DH, 96, 96, PixelFormats.Pbgra32);
            rtb.Render(dv);
            PngBitmapEncoder png = new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(rtb));
            string path = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Desktop),
                "TouchWall_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".png");
            using (FileStream fs = File.Create(path)) png.Save(fs);
            infoText.Text = "Opgeslagen: " + path;
        }

        // ─── Building the window ────────────────────────────────────────────
        void BuildUi()
        {
            Grid root = new Grid();
            root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            panelColumn = new ColumnDefinition { Width = new GridLength(400) };
            root.ColumnDefinitions.Add(panelColumn);

            drawingRoot = new Grid { Width = DW, Height = DH, Background = new SolidColorBrush(Color.FromRgb(0x10, 0x10, 0x14)), ClipToBounds = true };
            strokesCanvas = new Canvas(); targetsCanvas = new Canvas(); cursorsCanvas = new Canvas();
            drawingHint = new TextBlock { Foreground = Dim, FontSize = 30, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(120) };
            drawingRoot.Children.Add(targetsCanvas);
            drawingRoot.Children.Add(strokesCanvas);
            drawingRoot.Children.Add(cursorsCanvas);
            drawingRoot.Children.Add(drawingHint);
            drawingFrame = new Border { BorderBrush = new SolidColorBrush(Color.FromRgb(0x33, 0x33, 0x3D)), BorderThickness = new Thickness(1), Child = drawingRoot };
            drawingBox = new Viewbox { Stretch = Stretch.Uniform, Child = drawingFrame, Margin = new Thickness(14) };
            root.Children.Add(drawingBox);

            StackPanel p = new StackPanel { Margin = new Thickness(16, 12, 16, 16) };
            panelScroll = new ScrollViewer { Content = p, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Background = PanelBg };
            Grid.SetColumn(panelScroll, 1);
            root.Children.Add(panelScroll);
            Content = root;

            p.Children.Add(new TextBlock { Text = "Kinect Touch Wall", FontSize = 20, FontWeight = FontWeights.Bold, Foreground = Fg });
            p.Children.Add(new TextBlock { Text = "Tekenen met je vingers op een muur of tafel", Foreground = Dim, Margin = new Thickness(0, 0, 0, 6) });
            Buttons(p, new[] { "Volledig scherm (F11)", "UI verbergen (H)" }, new Action[] { delegate { ToggleFullscreen(this); }, TogglePanel });
            stepText = Info(p, "", true);
            stepText.Foreground = Fg; stepText.FontSize = 14; stepText.FontWeight = FontWeights.SemiBold;

            Header(p, "Stappen");
            Buttons(p, new[] { "1. Muur vastleggen (S)", "2. Hoeken aanklikken (K)", "Hoeken wissen" },
                new Action[] { CaptureSurface, StartCorners, ClearCorners });
            Buttons(p, new[] { "Tekening wissen (C)", "Apart venster / beamer (F)", "Screenshot" },
                new Action[] { ClearDrawing, OpenWallWindow, SaveScreenshot });
            infoText = Info(p, "");

            Header(p, "Wat de Kinect ziet");
            previewGrid = new Grid { Width = W, Height = H, Background = Brushes.Black };
            previewImage = new Image { Source = previewBitmap, Stretch = Stretch.Fill, RenderTransformOrigin = new Point(0.5, 0.5) };
            previewOverlay = new Canvas { IsHitTestVisible = false };
            previewGrid.Children.Add(previewImage);
            previewGrid.Children.Add(previewOverlay);
            previewGrid.MouseDown += OnPreviewClick;
            p.Children.Add(new Viewbox { Child = previewGrid, Width = 368, HorizontalAlignment = HorizontalAlignment.Left });
            rbDiff = Radio(p, "Afstand tot de muur (rood = op de muur, oranje = vinger erboven, geel = hand)", true);
            rbDepth = Radio(p, "Diepte", false);
            rbIr = Radio(p, "Infrarood", false);
            chkMirror = Check(p, "Spiegelen (links ↔ rechts, zonder hoeken)", false);
            chkMirror.Checked += delegate { previewImage.RenderTransform = new ScaleTransform(-1, 1); };
            chkMirror.Unchecked += delegate { previewImage.RenderTransform = Transform.Identity; };
            statusText = Info(p, "Kinect wordt gestart…", true);

            Header(p, "Gevoeligheid");
            sldContact = SliderRow(p, "Raakt de muur: onderkant vinger tot (mm)", 2, 25, 7);
            sldTouchMin = SliderRow(p, "Muur-ruis negeren tot (mm)", 1, 10, 3);
            sldFinger = SliderRow(p, "Vinger maximaal (mm dik)", 15, 60, 30);
            sldHoverMax = SliderRow(p, "Hand boven de muur tot (mm)", 40, 300, 150);
            sldMinSize = SliderRow(p, "Kleinste vinger (pixels)", 3, 60, 10);
            Info(p, "In het Kinect-beeld staat bij elke vinger hoe ver de onderkant van de muur is. Tekent een vinger die net boven de muur hangt? Verlaag \"raakt de muur\". Tekent een vinger op de muur niet? Verhoog het. Rode vlekken zonder vinger: verhoog \"muur-ruis negeren\" of leg de muur opnieuw vast.");

            Header(p, "Tekenen");
            sldBrush = SliderRow(p, "Penseeldikte", 2, 40, 10);
            chkColors = Check(p, "Elke vinger een eigen kleur", true);
            chkHover = Check(p, "Vingers en handen boven de muur tonen (gele ring)", true);
            chkTargets = Check(p, "Doelen-test: tik op de 9 doelen om de nauwkeurigheid te meten", false);
            chkTargets.Checked += delegate { BuildTargets(); ClearDrawing(); };
            chkTargets.Unchecked += delegate { BuildTargets(); };
            sldWidth = SliderRow(p, "Breedte van je tekenvlak op de muur (cm)", 20, 400, 100);
            targetText = Info(p, "", true);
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

        void Buttons(StackPanel p, string[] labels, Action[] actions)
        {
            WrapPanel row = new WrapPanel();
            for (int i = 0; i < labels.Length; i++)
            {
                Action a = actions[i];
                Button b = new Button { Content = labels[i], Padding = new Thickness(8, 4, 8, 4), Margin = new Thickness(0, 4, 6, 0), Focusable = false };
                b.Click += delegate { a(); };
                row.Children.Add(b);
            }
            p.Children.Add(row);
        }

        RadioButton Radio(StackPanel p, string text, bool isChecked)
        {
            RadioButton r = new RadioButton { Content = new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, Foreground = Fg }, GroupName = "view", IsChecked = isChecked, Margin = new Thickness(0, 2, 0, 2), Focusable = false };
            p.Children.Add(r);
            return r;
        }

        CheckBox Check(StackPanel p, string text, bool isChecked)
        {
            CheckBox c = new CheckBox { Content = new TextBlock { Text = text, TextWrapping = TextWrapping.Wrap, Foreground = Fg }, IsChecked = isChecked, Margin = new Thickness(0, 2, 0, 2), Focusable = false };
            p.Children.Add(c);
            return c;
        }

        Slider SliderRow(StackPanel p, string label, double min, double max, double value)
        {
            TextBlock t = new TextBlock { Foreground = Dim, FontSize = 12, Margin = new Thickness(0, 6, 0, 0) };
            Slider s = new Slider { Minimum = min, Maximum = max, Value = value, IsSnapToTickEnabled = true, TickFrequency = 1, Focusable = false };
            s.ValueChanged += delegate { t.Text = label + ": " + Math.Round(s.Value); };
            t.Text = label + ": " + Math.Round(value);
            p.Children.Add(t);
            p.Children.Add(s);
            return s;
        }

        // ─── Shapes ─────────────────────────────────────────────────────────
        static Ellipse AddDot(Canvas c, Point p, double r, Brush fill)
        {
            Ellipse e = new Ellipse { Width = 2 * r, Height = 2 * r, Fill = fill };
            Canvas.SetLeft(e, p.X - r); Canvas.SetTop(e, p.Y - r);
            c.Children.Add(e);
            return e;
        }

        static Ellipse AddRing(Canvas c, Point p, double r, Brush stroke, double w)
        {
            Ellipse e = new Ellipse { Width = 2 * r, Height = 2 * r, Stroke = stroke, StrokeThickness = w };
            Canvas.SetLeft(e, p.X - r); Canvas.SetTop(e, p.Y - r);
            c.Children.Add(e);
            return e;
        }

        static void AddLine(Canvas c, Point a, Point b, Brush stroke, double w)
        {
            c.Children.Add(new Line { X1 = a.X, Y1 = a.Y, X2 = b.X, Y2 = b.Y, Stroke = stroke, StrokeThickness = w });
        }

        static void AddText(Canvas c, string text, double x, double y, Brush fg, double size = 13)
        {
            TextBlock t = new TextBlock { Text = text, Foreground = fg, FontSize = size, FontWeight = FontWeights.Bold };
            Canvas.SetLeft(t, x); Canvas.SetTop(t, y);
            c.Children.Add(t);
        }
    }
}
