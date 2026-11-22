// Kinect Touch Wall: turns the Kinect's depth image into touches on a surface (wall or table).
// 1. Capture the empty surface: per pixel its distance and its noise.
// 2. Per frame: a pixel a little in front of the surface (a few mm to a few cm) is "touching",
//    a bit further out is "hovering"; everything else (the arm, the room) is ignored.
// 3. Touching pixels are cleaned up, grouped into blobs and tracked over time with IDs.
// Pure C# without Kinect types, so it can be tested without a Kinect.
using System;
using System.Collections.Generic;

namespace KinectTouchWall
{
    public class Touch
    {
        public int Id;
        public double U, V;        // smoothed position in the depth image (pixels)
        public int Size;           // pixels
        public int Age;            // frames seen; drawn from 2 on, so one-frame noise never draws
        public int Missing;        // frames not seen; ends after a short grace
    }

    public class Blob { public double U, V; public int Size; }

    public class TouchDetector
    {
        public const int W = 512, H = 424, N = W * H;
        public const int CaptureFrames = 60;

        // tuning (mm and pixels), set from the sliders
        public int TouchMin = 5, TouchMax = 25, HoverMax = 120, MinSize = 10;

        public float[] Surface, Noise;       // mm per pixel, 0 = unusable
        public bool HasSurface;
        public double SurfaceDistance, SurfaceNoise, SurfaceCoverage;
        public readonly byte[] Class = new byte[N];   // 0 = far / nothing, 1 = hover, 2 = touch, 3 = outside or no data
        public readonly List<Touch> Touches = new List<Touch>();
        public readonly List<Blob> Hovers = new List<Blob>();

        readonly bool[] roi = new bool[N];
        readonly byte[] clean = new byte[N];
        readonly int[] label = new int[N];
        readonly int[] stack = new int[N];
        double[] sum, sumSq;
        int[] count;
        int captured = -1, nextId = 1;

        public TouchDetector() { SetQuad(null); }

        // ─── Capturing the empty surface ─────────────────────────────────────
        public bool Capturing { get { return captured >= 0; } }
        public double CaptureProgress { get { return captured < 0 ? 0 : captured / (double)CaptureFrames; } }

        public void BeginCapture()
        {
            sum = new double[N]; sumSq = new double[N]; count = new int[N];
            captured = 0;
        }

        // returns true when the surface is complete
        public bool AddCaptureFrame(ushort[] depth)
        {
            if (captured < 0) return false;
            for (int i = 0; i < N; i++)
            {
                int d = depth[i];
                if (d == 0) continue;
                sum[i] += d; sumSq[i] += (double)d * d; count[i]++;
            }
            if (++captured < CaptureFrames) return false;

            Surface = new float[N]; Noise = new float[N];
            int usable = 0;
            double distSum = 0;
            List<float> noises = new List<float>();
            for (int i = 0; i < N; i++)
            {
                if (count[i] < CaptureFrames * 0.8) continue;   // too often no measurement: unreliable
                double mean = sum[i] / count[i], sd = Math.Sqrt(Math.Max(0, sumSq[i] / count[i] - mean * mean));
                Surface[i] = (float)mean; Noise[i] = (float)sd;
                usable++; distSum += mean;
                if (i % 7 == 0) noises.Add((float)sd);
            }
            noises.Sort();
            SurfaceCoverage = usable / (double)N;
            SurfaceDistance = usable > 0 ? distSum / usable : 0;
            SurfaceNoise = noises.Count > 0 ? noises[noises.Count / 2] : 0;
            HasSurface = usable > 0;
            captured = -1;
            sum = sumSq = null; count = null;
            Touches.Clear();
            return true;
        }

        // ─── Region of interest: the calibrated quad (depth pixels), or the whole image ─
        public void SetQuad(double[][] quad)
        {
            for (int v = 0; v < H; v++)
                for (int u = 0; u < W; u++)
                    roi[v * W + u] = quad == null || InsideGrown(quad, u, v, 12);
        }

        // inside the quad, or within `margin` pixels of it (so touches right at the edge still count)
        static bool InsideGrown(double[][] q, double u, double v, double margin)
        {
            if (Inside(q, u, v)) return true;
            for (int i = 0; i < 4; i++)
            {
                double[] a = q[i], b = q[(i + 1) % 4];
                double dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
                double t = len > 0 ? Math.Max(0, Math.Min(1, ((u - a[0]) * dx + (v - a[1]) * dy) / len)) : 0;
                double ex = a[0] + t * dx - u, ey = a[1] + t * dy - v;
                if (ex * ex + ey * ey <= margin * margin) return true;
            }
            return false;
        }

        public static bool Inside(double[][] q, double u, double v)
        {
            bool c = false;
            for (int i = 0, j = 3; i < 4; j = i++)
                if ((q[i][1] > v) != (q[j][1] > v) && u < (q[j][0] - q[i][0]) * (v - q[i][1]) / (q[j][1] - q[i][1]) + q[i][0]) c = !c;
            return c;
        }

        // ─── Per frame ───────────────────────────────────────────────────────
        public void Process(ushort[] depth)
        {
            if (!HasSurface) { Touches.Clear(); Hovers.Clear(); return; }
            for (int i = 0; i < N; i++)
            {
                float s = Surface[i];
                int d = depth[i];
                byte c = 0;
                if (!roi[i] || s <= 0 || d == 0) c = 3;
                else
                {
                    double diff = s - d;                                         // mm in front of the surface
                    double min = Math.Max(TouchMin, 3 * Noise[i]);               // never inside the noise of this pixel
                    if (diff >= min && diff <= TouchMax) c = 2;
                    else if (diff > TouchMax && diff <= HoverMax) c = 1;
                }
                Class[i] = c;
            }

            // clean the touch pixels: keep those with at least 6 of 8 touching neighbours. This removes the thin
            // fringe of in-between depths ("flying pixels") around a hand that hovers above the surface.
            Array.Clear(clean, 0, N);
            for (int v = 1; v < H - 1; v++)
                for (int u = 1; u < W - 1; u++)
                {
                    int i = v * W + u;
                    if (Class[i] != 2) continue;
                    int n = 0;
                    for (int dv = -1; dv <= 1; dv++)
                        for (int du = -1; du <= 1; du++)
                            if ((du != 0 || dv != 0) && Class[i + dv * W + du] == 2) n++;
                    if (n >= 6) clean[i] = 1;
                }

            List<Blob> found = Regions(clean, 1, MinSize);
            for (int i = 0; i < N; i++) clean[i] = Class[i] == 1 || Class[i] == 2 ? (byte)1 : (byte)0;
            List<Blob> hovers = Regions(clean, 1, 120);
            Hovers.Clear();
            foreach (Blob h in hovers)
            {
                bool nearTouch = false;
                foreach (Blob t in found) if (Math.Abs(t.U - h.U) + Math.Abs(t.V - h.V) < 40) nearTouch = true;
                if (!nearTouch) Hovers.Add(h);
            }
            Track(found);
        }

        List<Blob> Regions(byte[] mask, byte value, int minSize)
        {
            List<Blob> blobs = new List<Blob>();
            Array.Clear(label, 0, N);
            int next = 1;
            for (int start = 0; start < N; start++)
            {
                if (mask[start] != value || label[start] != 0) continue;
                int top = 0, size = 0;
                double su = 0, sv = 0;
                stack[top++] = start;
                label[start] = next;
                while (top > 0)
                {
                    int p = stack[--top], u = p % W, v = p / W;
                    size++; su += u; sv += v;
                    if (u > 0) Push(mask, value, p - 1, next, ref top);
                    if (u < W - 1) Push(mask, value, p + 1, next, ref top);
                    if (v > 0) Push(mask, value, p - W, next, ref top);
                    if (v < H - 1) Push(mask, value, p + W, next, ref top);
                }
                if (size >= minSize) blobs.Add(new Blob { U = su / size, V = sv / size, Size = size });
                next++;
            }
            return blobs;
        }

        void Push(byte[] mask, byte value, int q, int id, ref int top)
        {
            if (mask[q] != value || label[q] != 0) return;
            label[q] = id;
            stack[top++] = q;
        }

        // follow touches over frames: same finger = same ID, so strokes stay continuous
        void Track(List<Blob> blobs)
        {
            bool[] used = new bool[blobs.Count];
            foreach (Touch t in Touches)
            {
                int best = -1;
                double bd = 30 * 30;   // pixels a finger can move between two frames
                for (int i = 0; i < blobs.Count; i++)
                {
                    if (used[i]) continue;
                    double dx = blobs[i].U - t.U, dy = blobs[i].V - t.V, d = dx * dx + dy * dy;
                    if (d < bd) { bd = d; best = i; }
                }
                if (best >= 0)
                {
                    used[best] = true;
                    t.U += (blobs[best].U - t.U) * 0.6; t.V += (blobs[best].V - t.V) * 0.6;   // light smoothing
                    t.Size = blobs[best].Size; t.Age++; t.Missing = 0;
                }
                else t.Missing++;
            }
            Touches.RemoveAll(t => t.Missing > 2);   // a short grace: a flicker does not break the stroke
            for (int i = 0; i < blobs.Count; i++)
                if (!used[i]) Touches.Add(new Touch { Id = nextId++, U = blobs[i].U, V = blobs[i].V, Size = blobs[i].Size, Age = 1 });
        }
    }

    // ─── 4-corner calibration: depth image → surface coordinates (0..1) ─────
    public static class Homography
    {
        // h maps (u, v) to (x, y): x = (h0 u + h1 v + h2) / (h6 u + h7 v + 1), y = (h3 u + h4 v + h5) / (...)
        public static double[] Solve(double[][] src, double[][] dst)
        {
            double[,] a = new double[8, 9];
            for (int i = 0; i < 4; i++)
            {
                double u = src[i][0], v = src[i][1], x = dst[i][0], y = dst[i][1];
                double[] r1 = { u, v, 1, 0, 0, 0, -u * x, -v * x, x };
                double[] r2 = { 0, 0, 0, u, v, 1, -u * y, -v * y, y };
                for (int j = 0; j < 9; j++) { a[2 * i, j] = r1[j]; a[2 * i + 1, j] = r2[j]; }
            }
            for (int c = 0; c < 8; c++)   // Gaussian elimination with pivoting
            {
                int p = c;
                for (int r = c + 1; r < 8; r++) if (Math.Abs(a[r, c]) > Math.Abs(a[p, c])) p = r;
                if (Math.Abs(a[p, c]) < 1e-12) return null;
                for (int j = 0; j < 9; j++) { double t = a[c, j]; a[c, j] = a[p, j]; a[p, j] = t; }
                for (int r = 0; r < 8; r++)
                {
                    if (r == c) continue;
                    double f = a[r, c] / a[c, c];
                    for (int j = c; j < 9; j++) a[r, j] -= f * a[c, j];
                }
            }
            double[] h = new double[8];
            for (int i = 0; i < 8; i++) h[i] = a[i, 8] / a[i, i];
            return h;
        }

        public static void Map(double[] h, double u, double v, out double x, out double y)
        {
            double w = h[6] * u + h[7] * v + 1;
            x = (h[0] * u + h[1] * v + h[2]) / w;
            y = (h[3] * u + h[4] * v + h[5]) / w;
        }
    }
}
