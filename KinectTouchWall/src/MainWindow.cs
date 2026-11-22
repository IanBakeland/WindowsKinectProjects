// Kinect Touch Wall: draw with your fingers on a wall or table, seen by a Kinect v2.
// Left: the drawing (the "wall"). Right: the Kinect's view, the steps and the settings.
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
        const double DW = 1600, DH = 900;   // drawing size (units), scaled to fit any window

        // ─── Kinect ─────────────────────────────────────────────────────────
        KinectSensor sensor;
        DepthFrameReader depthReader;
        InfraredFrameReader irReader;
        readonly ushort[] depth = new ushort[N], ir = new ushort[N];
        readonly TouchDetector detector = new TouchDetector();
        int nDepth, depthFps;
        double processMs;

        // ─── Calibration: 4 corners touched on the surface ──────────────────
        static readonly string[] CornerNames = { "LINKERBOVENHOEK", "RECHTERBOVENHOEK", "RECHTERONDERHOEK", "LINKERONDERHOEK" };
        static readonly double[][] UnitCorners = { new double[] { 0, 0 }, new double[] { 1, 0 }, new double[] { 1, 1 }, new double[] { 0, 1 } };
        double[][] quad;                 // corners in the depth image
        double[] homography;             // depth image → drawing (0..1)
        int calibCorner = -1;            // -1 = not calibrating
        readonly List<double[]> calibPoints = new List<double[]>();
        bool waitRelease;
        int stableId;
        double stableU, stableV;
        DateTime stableSince;
        DateTime surfaceCountdownEnd = DateTime.MinValue;

        // ─── Drawing ────────────────────────────────────────────────────────
        static readonly Color[] Palette = {
            Color.FromRgb(0xFF, 0x6B, 0x5B), Color.FromRgb(0x4F, 0xC3, 0xF7), Color.FromRgb(0xFF, 0xD5, 0x4F),
            Color.FromRgb(0x81, 0xC7, 0x84), Color.FromRgb(0xBA, 0x68, 0xC8), Color.FromRgb(0xFF, 0xB7, 0x4D) };
        readonly Dictionary<int, Polyline> strokes = new Dictionary<int, Polyline>();
        Grid drawingRoot;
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
        Image previewImage;
        Canvas previewOverlay;
        WriteableBitmap previewBitmap = new WriteableBitmap(W, H, 96, 96, PixelFormats.Bgra32, null);
        readonly byte[] previewPixels = new byte[N * 4];
        TextBlock statusText, stepText, targetText, infoText;
        RadioButton rbDiff, rbDepth, rbIr;
        CheckBox chkMirror, chkHover, chkColors, chkTargets;
        Slider sldTouchMin, sldTouchMax, sldHoverMax, sldMinSize, sldBrush, sldWidth;

        public MainWindow()
        {
            Title = "Kinect Touch Wall";
            Width = 1600; Height = 950;
            Background = Bg;
            BuildUi();
            Loaded += delegate { StartKinect(); };
            Closing += delegate { StopKinect(); if (wallWindow != null) wallWindow.Close(); };
            KeyDown += OnKey;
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
            sensor.IsAvailableChanged += delegate { UpdateStatus(); };
            sensor.Open();
            UpdateStatus();
        }

        void StopKinect()
        {
            if (depthReader != null) depthReader.Dispose();
            if (irReader != null) irReader.Dispose();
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
                if (detector.AddCaptureFrame(depth)) { ClearDrawing(); UpdateStatus(); }
            }
            else
            {
                DateTime t0 = DateTime.Now;
                detector.TouchMin = (int)sldTouchMin.Value;
                detector.TouchMax = Math.Max(detector.TouchMin + 2, (int)sldTouchMax.Value);
                detector.HoverMax = Math.Max(detector.TouchMax + 5, (int)sldHoverMax.Value);
                detector.MinSize = (int)sldMinSize.Value;
                detector.Process(depth);
                processMs += ((DateTime.Now - t0).TotalMilliseconds - processMs) * 0.1;
                UpdateCalibration();
                UpdateDrawing();
            }
            RenderPreview();
        }

        // ─── Surface ────────────────────────────────────────────────────────
        void CaptureSurface()
        {
            if (sensor == null) return;
            surfaceCountdownEnd = DateTime.Now.AddSeconds(3);   // time to take your hands away
            DispatcherTimer t = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
            t.Tick += delegate { t.Stop(); surfaceCountdownEnd = DateTime.MinValue; detector.BeginCapture(); };
            t.Start();
        }

        // ─── Calibration ────────────────────────────────────────────────────
        void StartCalibration()
        {
            if (!detector.HasSurface) { MessageBox.Show("Leg eerst het oppervlak vast (stap 2)."); return; }
            quad = null; homography = null;
            detector.SetQuad(null);
            calibPoints.Clear();
            calibCorner = 0;
            waitRelease = detector.Touches.Count > 0;
            stableId = -1;
            ClearDrawing();
        }

        void ClearCalibration()
        {
            calibCorner = -1; quad = null; homography = null;
            calibPoints.Clear();
            detector.SetQuad(null);
            ClearDrawing();
        }

        // a corner counts when exactly one finger touches and stays still for a second
        void UpdateCalibration()
        {
            if (calibCorner < 0) return;
            List<Touch> live = detector.Touches.FindAll(t => t.Age >= 3 && t.Missing == 0);
            if (waitRelease) { if (live.Count == 0) waitRelease = false; return; }
            if (live.Count != 1) { stableId = -1; return; }
            Touch touch = live[0];
            if (touch.Id != stableId || Math.Abs(touch.U - stableU) + Math.Abs(touch.V - stableV) > 5)
            {
                stableId = touch.Id; stableU = touch.U; stableV = touch.V; stableSince = DateTime.Now;
                return;
            }
            if ((DateTime.Now - stableSince).TotalSeconds < 1) return;
            calibPoints.Add(new double[] { touch.U, touch.V });
            System.Media.SystemSounds.Asterisk.Play();
            waitRelease = true;
            stableId = -1;
            if (++calibCorner < 4) return;
            double[][] q = calibPoints.ToArray();
            double[] h = Homography.Solve(q, UnitCorners);
            calibCorner = -1;
            if (h == null) { MessageBox.Show("De 4 hoeken liggen op één lijn. Probeer opnieuw."); calibPoints.Clear(); return; }
            quad = q; homography = h;
            detector.SetQuad(q);
            ClearDrawing();
        }

        bool ToDrawing(double u, double v, out Point p)
        {
            double x, y;
            if (homography != null) Homography.Map(homography, u, v, out x, out y);
            else { x = u / W; y = v / H; if (chkMirror.IsChecked == true) x = 1 - x; }
            p = new Point(x * DW, y * DH);
            return x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05;
        }

        // ─── Drawing ────────────────────────────────────────────────────────
        Brush BrushFor(int id)
        {
            return new SolidColorBrush(chkColors.IsChecked == true ? Palette[id % Palette.Length] : Color.FromRgb(0xF4, 0xF1, 0xE8));
        }

        void UpdateDrawing()
        {
            cursorsCanvas.Children.Clear();
            double size = sldBrush.Value;
            HashSet<int> alive = new HashSet<int>();
            foreach (Touch t in detector.Touches)
            {
                if (t.Age < 2) continue;   // one-frame flickers never draw
                alive.Add(t.Id);
                Point p;
                if (!ToDrawing(t.U, t.V, out p)) continue;
                if (calibCorner < 0)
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
            List<int> ended = new List<int>();
            foreach (int id in strokes.Keys) if (!alive.Contains(id)) ended.Add(id);
            foreach (int id in ended) strokes.Remove(id);

            if (chkHover.IsChecked == true)
                foreach (Blob h in detector.Hovers)
                {
                    Point p;
                    if (ToDrawing(h.U, h.V, out p)) AddRing(cursorsCanvas, p, 26, new SolidColorBrush(Color.FromArgb(150, 255, 213, 79)), 3);
                }
            if (calibCorner >= 0)   // where to touch now
            {
                Point c = new Point(UnitCorners[calibCorner][0] * DW, UnitCorners[calibCorner][1] * DH);
                AddRing(cursorsCanvas, c, 40, Accent, 6);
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
                homography == null ? "\n(Kalibreer eerst de 4 hoeken, anders zegt dit weinig.)" : "");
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
                        if (c[i] == 2) { r = 255; g = 60; b = 50; }
                        else if (c[i] == 1) { r = 255; g = 200; b = 40; }
                        else if (c[i] == 3 && d != 0) { r = (byte)(grey / 4); g = (byte)(grey / 4); b = (byte)(grey / 3); }
                    }
                }
                previewPixels[o] = b; previewPixels[o + 1] = g; previewPixels[o + 2] = r; previewPixels[o + 3] = 255;
            }
            previewBitmap.WritePixels(new Int32Rect(0, 0, W, H), previewPixels, W * 4, 0);

            previewOverlay.Children.Clear();
            bool mirror = chkMirror.IsChecked == true;
            Func<double, double> X = u => mirror ? W - u : u;
            if (quad != null)
                for (int k = 0; k < 4; k++)
                    AddLine(previewOverlay, new Point(X(quad[k][0]), quad[k][1]), new Point(X(quad[(k + 1) % 4][0]), quad[(k + 1) % 4][1]), Brushes.LimeGreen, 2);
            foreach (double[] pt in calibPoints) AddDot(previewOverlay, new Point(X(pt[0]), pt[1]), 5, Brushes.LimeGreen);
            foreach (Touch t in detector.Touches)
            {
                if (t.Age < 2) continue;
                AddRing(previewOverlay, new Point(X(t.U), t.V), 9, Brushes.White, 2);
                AddText(previewOverlay, t.Id.ToString(), X(t.U) + 10, t.V - 16, Brushes.White);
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
                s += string.Format(CultureInfo.InvariantCulture, "\noppervlak op {0:0.00} m · ruis {1:0.0} mm · {2:0}% bruikbaar",
                    detector.SurfaceDistance / 1000, detector.SurfaceNoise, detector.SurfaceCoverage * 100);
            else s += "\noppervlak nog niet vastgelegd";
            s += homography != null ? "\n4 hoeken gekalibreerd" : "\nniet gekalibreerd (hele beeld = hele tekenvlak)";
            int live = detector.Touches.FindAll(t => t.Age >= 2).Count;
            s += "\naanrakingen: " + live + " · zweven: " + detector.Hovers.Count;
            statusText.Text = s;
        }

        void UpdateSteps()
        {
            string step;
            if (sensor == null || !sensor.IsAvailable) step = "Sluit de Kinect aan.";
            else if (surfaceCountdownEnd > DateTime.Now)
                step = "Haal je handen en armen uit beeld… " + Math.Ceiling((surfaceCountdownEnd - DateTime.Now).TotalSeconds);
            else if (detector.Capturing) step = string.Format("Oppervlak vastleggen… {0:0}%", detector.CaptureProgress * 100);
            else if (!detector.HasSurface)
                step = "Stap 1. Richt de Kinect op de muur of tafel, 0,8 tot 1,5 m ver, liefst schuin van boven.\nStap 2. Klik \"Oppervlak vastleggen\" (S).";
            else if (calibCorner >= 0)
                step = waitRelease ? "Laat los…" : "Kalibreren " + (calibCorner + 1) + "/4: raak de " + CornerNames[calibCorner]
                    + " van je tekenvlak aan en houd 1 seconde stil.";
            else step = homography == null
                ? "Teken met je vingers! Optioneel: \"4 hoeken kalibreren\" (K), zodat het tekenvlak precies op je muur past."
                : "Teken met je vingers! Rode vlekken in het Kinect-beeld = aanraking, geel = zweven.";
            stepText.Text = step;
            drawingHint.Visibility = detector.HasSurface && calibCorner < 0 ? Visibility.Collapsed : Visibility.Visible;
            drawingHint.Text = step;
            UpdateStatus();
        }

        // ─── Keys, screenshot, separate window ──────────────────────────────
        void OnKey(object s, KeyEventArgs e)
        {
            if (e.Key == Key.C) ClearDrawing();
            else if (e.Key == Key.S) CaptureSurface();
            else if (e.Key == Key.K) StartCalibration();
            else if (e.Key == Key.F) OpenWallWindow();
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
            else { w.WindowStyle = WindowStyle.None; w.WindowState = WindowState.Maximized; }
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
            root.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(400) });

            drawingRoot = new Grid { Width = DW, Height = DH, Background = new SolidColorBrush(Color.FromRgb(0x10, 0x10, 0x14)), ClipToBounds = true };
            strokesCanvas = new Canvas(); targetsCanvas = new Canvas(); cursorsCanvas = new Canvas();
            drawingHint = new TextBlock { Foreground = Dim, FontSize = 30, TextWrapping = TextWrapping.Wrap, TextAlignment = TextAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center, HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(120) };
            drawingRoot.Children.Add(targetsCanvas);
            drawingRoot.Children.Add(strokesCanvas);
            drawingRoot.Children.Add(cursorsCanvas);
            drawingRoot.Children.Add(drawingHint);
            Border frame = new Border { BorderBrush = new SolidColorBrush(Color.FromRgb(0x33, 0x33, 0x3D)), BorderThickness = new Thickness(1), Child = drawingRoot };
            root.Children.Add(new Viewbox { Stretch = Stretch.Uniform, Child = frame, Margin = new Thickness(14) });

            StackPanel p = new StackPanel { Margin = new Thickness(16, 12, 16, 16) };
            ScrollViewer scroll = new ScrollViewer { Content = p, VerticalScrollBarVisibility = ScrollBarVisibility.Auto, Background = PanelBg };
            Grid.SetColumn(scroll, 1);
            root.Children.Add(scroll);
            Content = root;

            p.Children.Add(new TextBlock { Text = "Kinect Touch Wall", FontSize = 20, FontWeight = FontWeights.Bold, Foreground = Fg });
            p.Children.Add(new TextBlock { Text = "Tekenen met je vingers op een muur of tafel", Foreground = Dim, Margin = new Thickness(0, 0, 0, 6) });
            stepText = Info(p, "", true);
            stepText.Foreground = Fg; stepText.FontSize = 14; stepText.FontWeight = FontWeights.SemiBold;

            Header(p, "Stappen");
            Buttons(p, new[] { "Oppervlak vastleggen (S)", "4 hoeken kalibreren (K)", "Kalibratie wissen" },
                new Action[] { CaptureSurface, StartCalibration, ClearCalibration });
            Buttons(p, new[] { "Tekening wissen (C)", "Apart venster / beamer (F)", "Screenshot" },
                new Action[] { ClearDrawing, OpenWallWindow, SaveScreenshot });
            infoText = Info(p, "");

            Header(p, "Wat de Kinect ziet");
            Grid preview = new Grid { Width = W, Height = H, Background = Brushes.Black };
            previewImage = new Image { Source = previewBitmap, Stretch = Stretch.Fill, RenderTransformOrigin = new Point(0.5, 0.5) };
            previewOverlay = new Canvas { IsHitTestVisible = false };
            preview.Children.Add(previewImage);
            preview.Children.Add(previewOverlay);
            p.Children.Add(new Viewbox { Child = preview, Width = 360, HorizontalAlignment = HorizontalAlignment.Left });
            rbDiff = Radio(p, "Afstand tot het oppervlak (rood = aanraken, geel = zweven)", true);
            rbDepth = Radio(p, "Diepte", false);
            rbIr = Radio(p, "Infrarood", false);
            chkMirror = Check(p, "Spiegelen (links ↔ rechts, zonder kalibratie)", false);
            chkMirror.Checked += delegate { previewImage.RenderTransform = new ScaleTransform(-1, 1); };
            chkMirror.Unchecked += delegate { previewImage.RenderTransform = Transform.Identity; };
            statusText = Info(p, "Kinect wordt gestart…", true);

            Header(p, "Gevoeligheid");
            sldTouchMin = SliderRow(p, "Aanraken vanaf (mm boven het oppervlak)", 2, 20, 5);
            sldTouchMax = SliderRow(p, "Aanraken tot (mm)", 10, 60, 25);
            sldHoverMax = SliderRow(p, "Zweven tot (mm)", 40, 300, 120);
            sldMinSize = SliderRow(p, "Kleinste aanraking (pixels)", 3, 60, 10);
            Info(p, "Te veel valse aanrakingen? Verhoog \"aanraken vanaf\" of \"kleinste aanraking\". Wordt een vinger niet gezien? Verlaag ze of verhoog \"aanraken tot\".");

            Header(p, "Tekenen");
            sldBrush = SliderRow(p, "Penseeldikte", 2, 40, 10);
            chkColors = Check(p, "Elke vinger een eigen kleur", true);
            chkHover = Check(p, "Zwevende handen tonen (gele ring)", true);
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
                Button b = new Button { Content = labels[i], Padding = new Thickness(8, 4, 8, 4), Margin = new Thickness(0, 4, 6, 0) };
                b.Click += delegate { a(); };
                row.Children.Add(b);
            }
            p.Children.Add(row);
        }

        RadioButton Radio(StackPanel p, string text, bool isChecked)
        {
            RadioButton r = new RadioButton { Content = text, GroupName = "view", IsChecked = isChecked, Foreground = Fg, Margin = new Thickness(0, 2, 0, 2) };
            p.Children.Add(r);
            return r;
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
            Slider s = new Slider { Minimum = min, Maximum = max, Value = value, IsSnapToTickEnabled = true, TickFrequency = 1 };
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

        static void AddText(Canvas c, string text, double x, double y, Brush fg)
        {
            TextBlock t = new TextBlock { Text = text, Foreground = fg, FontSize = 13, FontWeight = FontWeights.Bold };
            Canvas.SetLeft(t, x); Canvas.SetTop(t, y);
            c.Children.Add(t);
        }
    }
}
