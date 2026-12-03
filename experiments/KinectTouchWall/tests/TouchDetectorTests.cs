// Self-check for TouchDetector, without a Kinect: a simulated slanted wall and a simulated finger.
// TouchDetector has no Kinect types on purpose, so this compiles with only TouchDetector.cs (see test.bat).
// Exit code 0 = all checks passed.
using System;

namespace KinectTouchWall
{
    public static class TouchDetectorTests
    {
        // the simulated wall: z = Pa·x + Pb·y + Pc (mm, camera space), about 17° slanted towards the camera
        const double Pa = 0.0, Pb = 0.3, Pc = 1000.0;
        static int failures;

        public static int Main()
        {
            TouchDetector d = new TouchDetector();
            ushort[] wall = Frame(-1);
            d.BeginCapture();
            bool done = false;
            for (int i = 0; i < TouchDetector.CaptureFrames; i++) done = d.AddCaptureFrame(wall);
            Check(done && d.HasSurface, "the empty wall is captured as a plane");
            Check(Math.Abs(d.PlaneTilt - Math.Atan(Pb) * 180 / Math.PI) < 1, "wall tilt " + d.PlaneTilt.ToString("0.0") + " degrees (expected 16.7)");
            Check(d.PlaneRms < 1, "wall flatness " + d.PlaneRms.ToString("0.00") + " mm (expected < 1)");

            Run(d, wall, 3);
            Check(d.Touches.Count == 0, "an empty wall gives no fingers");

            Run(d, Frame(15), 4);
            Check(d.Touches.Count == 1 && !d.Touches[0].Down, "a finger 15 mm above the wall is seen but does not touch");

            Run(d, Frame(4), 4);
            Check(d.Touches.Count == 1 && d.Touches[0].Down && d.Touches[0].DownFrames >= 2, "a finger 4 mm from the wall touches");
            int id = d.Touches.Count == 1 ? d.Touches[0].Id : -1;

            Run(d, Frame(15), 4);
            Check(d.Touches.Count == 1 && !d.Touches[0].Down && d.Touches[0].Id == id, "lifting the finger ends the touch (same finger id)");

            Run(d, wall, 4);
            Check(d.Touches.Count == 0, "the finger is forgotten shortly after it leaves");

            // the 4 clicked corners must land exactly on the corners of the drawing
            double[][] quad = { new double[] { 100, 80 }, new double[] { 400, 90 }, new double[] { 410, 330 }, new double[] { 90, 320 } };
            double[][] unit = { new double[] { 0, 0 }, new double[] { 1, 0 }, new double[] { 1, 1 }, new double[] { 0, 1 } };
            double[] h = Homography.Solve(quad, unit);
            bool cornersOk = h != null;
            for (int k = 0; k < 4 && cornersOk; k++)
            {
                double x, y;
                Homography.Map(h, quad[k][0], quad[k][1], out x, out y);
                cornersOk = Math.Abs(x - unit[k][0]) < 1e-6 && Math.Abs(y - unit[k][1]) < 1e-6;
            }
            Check(cornersOk, "the homography maps the 4 corners onto the drawing's corners");
            Check(TouchDetector.Inside(quad, 250, 200) && !TouchDetector.Inside(quad, 20, 20), "inside / outside the drawing area");

            Console.WriteLine(failures == 0 ? "All checks passed." : failures + " check(s) failed.");
            return failures == 0 ? 0 : 1;
        }

        // A depth frame (mm per pixel) of the wall. With fingerHeight >= 0 there is also a 12 × 12 pixel
        // "finger" that many mm in front of the wall, measured straight out from it like TouchDetector does.
        static ushort[] Frame(double fingerHeight)
        {
            double pk = 1 / Math.Sqrt(Pa * Pa + Pb * Pb + 1);
            ushort[] f = new ushort[TouchDetector.N];
            for (int v = 0; v < TouchDetector.H; v++)
                for (int u = 0; u < TouchDetector.W; u++)
                {
                    double tx = (u - 255.5) / 365.5, ty = (211.5 - v) / 365.5;   // TouchDetector's default lens model
                    double den = 1 - Pa * tx - Pb * ty;                           // where this pixel's ray meets the plane
                    bool finger = fingerHeight >= 0 && u >= 250 && u < 262 && v >= 206 && v < 218;
                    double depth = (finger ? Pc - fingerHeight / pk : Pc) / den;
                    f[v * TouchDetector.W + u] = (ushort)Math.Round(depth);       // the Kinect reports whole mm
                }
            return f;
        }

        static void Run(TouchDetector d, ushort[] frame, int frames)
        {
            for (int i = 0; i < frames; i++) d.Process(frame);
        }

        static void Check(bool ok, string what)
        {
            Console.WriteLine((ok ? "ok    " : "FAIL  ") + what);
            if (!ok) failures++;
        }
    }
}
