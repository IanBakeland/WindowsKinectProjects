// Kinect Touch Wall: entry point.
using System;
using System.Windows;

namespace KinectTouchWall
{
    public static class Program
    {
        [STAThread]
        public static void Main()
        {
            Application app = new Application();
            app.DispatcherUnhandledException += delegate(object s, System.Windows.Threading.DispatcherUnhandledExceptionEventArgs e)
            {
                MessageBox.Show(e.Exception.ToString(), "Kinect Touch Wall: fout");
                e.Handled = true;
            };
            app.Run(new MainWindow());
        }
    }
}
