// Kinect v2 Explorer: face tracking (bounding box, 5 face points, head rotation, expressions) for up to 6 people.
// Only built when build.bat finds the Face files of the Kinect SDK (FACE defined); otherwise a stub below.
using System;
using Microsoft.Kinect;
#if FACE
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using System.Windows;
using Microsoft.Kinect.Face;
#endif

namespace KinectExplorer
{
#if FACE
    public class FaceTracker : IDisposable
    {
        const FaceFrameFeatures Features =
            FaceFrameFeatures.BoundingBoxInColorSpace | FaceFrameFeatures.PointsInColorSpace |
            FaceFrameFeatures.BoundingBoxInInfraredSpace | FaceFrameFeatures.PointsInInfraredSpace |
            FaceFrameFeatures.RotationOrientation | FaceFrameFeatures.FaceEngagement | FaceFrameFeatures.Glasses |
            FaceFrameFeatures.Happy | FaceFrameFeatures.LeftEyeClosed | FaceFrameFeatures.RightEyeClosed |
            FaceFrameFeatures.LookingAway | FaceFrameFeatures.MouthMoved | FaceFrameFeatures.MouthOpen;

        readonly FaceFrameSource[] sources;
        readonly FaceFrameReader[] readers;
        readonly FaceFrameResult[] results;

        public static FaceTracker TryCreate(KinectSensor sensor, int count, out string note)
        {
            try { note = ""; return new FaceTracker(sensor, count); }
            catch (Exception ex)
            {
                note = "Gezichtsherkenning kon niet starten (staan Kinect20.Face.dll en de map NuiDatabase naast het programma?)\n" + ex.Message;
                return null;
            }
        }

        FaceTracker(KinectSensor sensor, int count)
        {
            sources = new FaceFrameSource[count];
            readers = new FaceFrameReader[count];
            results = new FaceFrameResult[count];
            for (int i = 0; i < count; i++)
            {
                int index = i;
                sources[i] = new FaceFrameSource(sensor, 0, Features);
                readers[i] = sources[i].OpenReader();
                readers[i].FrameArrived += delegate(object s, FaceFrameArrivedEventArgs e) { OnFace(index, e); };
            }
        }

        void OnFace(int i, FaceFrameArrivedEventArgs e)
        {
            using (FaceFrame f = e.FrameReference.AcquireFrame())
            {
                if (f == null) return;
                results[i] = f.IsTrackingIdValid ? f.FaceFrameResult : null;
            }
        }

        // follow the person in each body slot
        public void Update(Body[] bodies)
        {
            for (int i = 0; i < sources.Length && i < bodies.Length; i++)
            {
                Body b = bodies[i];
                if (b != null && b.IsTracked)
                {
                    if (sources[i].TrackingId != b.TrackingId) { sources[i].TrackingId = b.TrackingId; results[i] = null; }
                }
                else results[i] = null;
            }
        }

        public FaceInfo Get(int i)
        {
            FaceFrameResult r = i < results.Length ? results[i] : null;
            if (r == null) return null;
            FaceInfo info = new FaceInfo();
            info.BoxColor = ToRect(r.FaceBoundingBoxInColorSpace);
            info.BoxInfrared = ToRect(r.FaceBoundingBoxInInfraredSpace);
            info.PointsColor = ToPoints(r.FacePointsInColorSpace);
            info.PointsInfrared = ToPoints(r.FacePointsInInfraredSpace);

            double pitch, yaw, roll;
            ToEuler(r.FaceRotationQuaternion, out pitch, out yaw, out roll);
            StringBuilder sb = new StringBuilder();
            sb.AppendLine("  hoofd knikt " + F(pitch) + "°, draait " + F(yaw) + "°, kantelt " + F(roll) + "°");
            if (r.FaceProperties != null)
                foreach (KeyValuePair<FaceProperty, DetectionResult> kv in r.FaceProperties)
                    sb.AppendLine("  " + Name(kv.Key).PadRight(16) + Answer(kv.Value));
            info.Text = sb.ToString().TrimEnd();
            return info;
        }

        static Rect ToRect(RectI b) { return new Rect(b.Left, b.Top, Math.Max(0, b.Right - b.Left), Math.Max(0, b.Bottom - b.Top)); }

        static Point[] ToPoints(IReadOnlyDictionary<FacePointType, PointF> d)
        {
            List<Point> list = new List<Point>();
            if (d != null) foreach (KeyValuePair<FacePointType, PointF> kv in d) list.Add(new Point(kv.Value.X, kv.Value.Y));
            return list.ToArray();
        }

        static void ToEuler(Vector4 q, out double pitch, out double yaw, out double roll)
        {
            double x = q.X, y = q.Y, z = q.Z, w = q.W;
            pitch = Math.Atan2(2 * (y * z + w * x), w * w - x * x - y * y + z * z) * 180 / Math.PI;
            yaw = Math.Asin(Math.Max(-1, Math.Min(1, 2 * (w * y - x * z)))) * 180 / Math.PI;
            roll = Math.Atan2(2 * (x * y + w * z), w * w + x * x - y * y - z * z) * 180 / Math.PI;
        }

        static string F(double v) { return v.ToString("+0;-0", CultureInfo.InvariantCulture); }

        static string Name(FaceProperty p)
        {
            switch (p)
            {
                case FaceProperty.Happy: return "lacht";
                case FaceProperty.Engaged: return "kijkt naar Kinect";
                case FaceProperty.WearingGlasses: return "bril";
                case FaceProperty.LeftEyeClosed: return "linkeroog dicht";
                case FaceProperty.RightEyeClosed: return "rechteroog dicht";
                case FaceProperty.MouthOpen: return "mond open";
                case FaceProperty.MouthMoved: return "mond beweegt";
                case FaceProperty.LookingAway: return "kijkt weg";
                default: return p.ToString();
            }
        }

        static string Answer(DetectionResult r)
        {
            switch (r)
            {
                case DetectionResult.Yes: return "ja";
                case DetectionResult.Maybe: return "misschien";
                case DetectionResult.No: return "nee";
                default: return "onbekend";
            }
        }

        public void Dispose()
        {
            foreach (FaceFrameReader r in readers) if (r != null) r.Dispose();
            foreach (FaceFrameSource s in sources) if (s != null) s.Dispose();
        }
    }
#else
    // built without the Face files of the SDK: face tracking switched off
    public class FaceTracker : IDisposable
    {
        public static FaceTracker TryCreate(KinectSensor sensor, int count, out string note)
        {
            note = "Gezichtsherkenning niet meegebouwd: build.bat vond de Face-bestanden van het Kinect SDK niet.";
            return null;
        }
        public void Update(Body[] bodies) { }
        public FaceInfo Get(int i) { return null; }
        public void Dispose() { }
    }
#endif
}
