# Windows Projects: Kinect v2 demos

Small Windows demos made while testing a **Kinect v2 (Xbox One)** for *Data Web*, an interactive installation concept for ARCHITECT@WORK Kortrijk 2027 (student project, bachelor DEVINE, Group 19). Each folder is a demo of its own, with its own README.

| Folder | What it is | Built with |
| :--- | :--- | :--- |
| [KinectExplorer](experiments/KinectExplorer) | Shows everything the Kinect can do: colour, depth, infrared, skeletons (6 people, 25 joints), hand states, body index, face and audio direction. Every feature has its own checkbox. | C# / WPF |
| [KinectTouchWall](experiments/KinectTouchWall) | Turns any wall or table into a touch surface with the depth camera: the wall is measured as a plane, the corners are clicked in the colour image, and only fingers that touch the wall draw. | C# / WPF |
| [WallDemoKinect](WallDemoKinect) | The *Data Web* wall: about 200,000 GPU particles (Three.js) that you move with your hands, as an Electron app, with a small C# bridge that sends the Kinect's skeletons over a local WebSocket. | Electron, Three.js, C# |

## What you need

- A normal **Windows 10 or 11 PC with an Intel or AMD processor** and a USB 3 port. The Kinect v2 does not work on a Mac, in a virtual machine or on Windows on ARM.
- The **Kinect v2** with its Windows adapter.
- The free **[Kinect for Windows SDK 2.0](https://www.microsoft.com/en-us/download/details.aspx?id=44561)**.

The C# demos need no Visual Studio: `build.bat` uses the C# compiler that comes with Windows (.NET Framework 4). The code is written for that compiler (C# 5).

## Notes

- All material content in the demos is placeholder text, not real products or partners.
- The Kinect only measures distance and body joints in these demos. Nothing is recorded or stored.
- Not included: Microsoft's Kinect files (`Microsoft.Kinect.dll`, face models) and built installers. The build scripts copy the Kinect files from the installed SDK.
- Setup notes per demo are in Dutch (`LEESMIJ.txt` / `DOCUMENTATIE.md`).
