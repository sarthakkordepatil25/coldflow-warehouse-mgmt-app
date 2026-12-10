// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Graphics (CG) | Course Outcome: CO5
// File    : CO5_CohenSutherland_Clipping.cpp
// Purpose : Cohen-Sutherland 2D floor-plan line clipping algorithm
// =============================================================================

#if defined(__APPLE__)
#define GL_SILENCE_DEPRECATION
#include <OpenGL/gl.h>
#include <OpenGL/glu.h>
#include <GLUT/glut.h>
#else
#include <GL/freeglut.h>
#include <GL/gl.h>
#include <GL/glu.h>
#endif
#include <algorithm>
#include <cstdio>
#include <cstdlib>

static const int CS_INSIDE = 0; // 0000
static const int CS_LEFT   = 1; // 0001
static const int CS_RIGHT  = 2; // 0010
static const int CS_BOTTOM = 4; // 0100
static const int CS_TOP    = 8; // 1000

static bool clippingEnabled = true;

static void drawText(float x, float y, const char* s) {
    glRasterPos2f(x, y);
    for (int i = 0; s[i] != '\0'; ++i) {
        glutBitmapCharacter(GLUT_BITMAP_8_BY_13, s[i]);
    }
}

static int computeOutCode(float x, float y, float xmin, float xmax, float ymin, float ymax) {
    int code = CS_INSIDE;
    if (x < xmin)      code |= CS_LEFT;
    else if (x > xmax) code |= CS_RIGHT;
    if (y < ymin)      code |= CS_BOTTOM;
    else if (y > ymax) code |= CS_TOP;
    return code;
}

static bool cohenSutherlandClip(float &x0, float &y0, float &x1, float &y1,
                                float xmin, float xmax, float ymin, float ymax) {
    int outCode0 = computeOutCode(x0, y0, xmin, xmax, ymin, ymax);
    int outCode1 = computeOutCode(x1, y1, xmin, xmax, ymin, ymax);

    while (true) {
        if ((outCode0 | outCode1) == 0) return true;
        if (outCode0 & outCode1) return false;

        float x = 0.0f, y = 0.0f;
        int outCodeOut = outCode0 ? outCode0 : outCode1;
        if (outCodeOut & CS_TOP) {
            x = x0 + (x1 - x0) * (ymax - y0) / (y1 - y0);
            y = ymax;
        } else if (outCodeOut & CS_BOTTOM) {
            x = x0 + (x1 - x0) * (ymin - y0) / (y1 - y0);
            y = ymin;
        } else if (outCodeOut & CS_RIGHT) {
            y = y0 + (y1 - y0) * (xmax - x0) / (x1 - x0);
            x = xmax;
        } else if (outCodeOut & CS_LEFT) {
            y = y0 + (y1 - y0) * (xmin - x0) / (x1 - x0);
            x = xmin;
        }

        if (outCodeOut == outCode0) {
            x0 = x; y0 = y;
            outCode0 = computeOutCode(x0, y0, xmin, xmax, ymin, ymax);
        } else {
            x1 = x; y1 = y;
            outCode1 = computeOutCode(x1, y1, xmin, xmax, ymin, ymax);
        }
    }
}

static void display() {
    glClear(GL_COLOR_BUFFER_BIT);
    int w = glutGet(GLUT_WINDOW_WIDTH), h = std::max(1, glutGet(GLUT_WINDOW_HEIGHT));

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluOrtho2D(0, w, 0, h);
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();

    float winXmin = w * 0.25f, winXmax = w * 0.75f;
    float winYmin = h * 0.22f, winYmax = h * 0.78f;

    // Amber clipping window
    glColor3f(0.96f, 0.62f, 0.07f);
    glLineWidth(2.0f);
    glBegin(GL_LINE_LOOP);
    glVertex2f(winXmin, winYmin);
    glVertex2f(winXmax, winYmin);
    glVertex2f(winXmax, winYmax);
    glVertex2f(winXmin, winYmax);
    glEnd();

    struct SampleLine { float x0, y0, x1, y1; };
    SampleLine aisles[] = {
        {w * 0.08f, h * 0.35f, w * 0.92f, h * 0.35f},
        {w * 0.08f, h * 0.65f, w * 0.92f, h * 0.65f},
        {w * 0.38f, h * 0.08f, w * 0.38f, h * 0.90f},
        {w * 0.62f, h * 0.08f, w * 0.62f, h * 0.90f},
        {w * 0.12f, h * 0.12f, w * 0.88f, h * 0.88f}
    };

    for (const auto& line : aisles) {
        glColor3f(0.65f, 0.22f, 0.25f);
        glLineWidth(1.2f);
        glBegin(GL_LINES);
        glVertex2f(line.x0, line.y0);
        glVertex2f(line.x1, line.y1);
        glEnd();

        if (clippingEnabled) {
            float cx0 = line.x0, cy0 = line.y0, cx1 = line.x1, cy1 = line.y1;
            if (cohenSutherlandClip(cx0, cy0, cx1, cy1, winXmin, winXmax, winYmin, winYmax)) {
                glColor3f(0.18f, 0.88f, 0.42f);
                glLineWidth(3.0f);
                glBegin(GL_LINES);
                glVertex2f(cx0, cy0);
                glVertex2f(cx1, cy1);
                glEnd();
            }
        }
    }

    glColor3f(0.22f, 0.74f, 0.97f);
    drawText(18, h - 26, clippingEnabled
             ? "CO5: Cohen-Sutherland 2D Line Clipping [ON] (Green=Clipped, Red=Rejected)"
             : "CO5: Cohen-Sutherland 2D Line Clipping [OFF]");
    glColor3f(0.85f, 0.90f, 0.95f);
    drawText(18, 22, "Controls: C Toggle Clipping | ESC Exit");

    glutSwapBuffers();
}

static void keyboard(unsigned char key, int, int) {
    if (key == 'c' || key == 'C') clippingEnabled = !clippingEnabled;
    else if (key == 27) std::exit(0);
    glutPostRedisplay();
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB);
    glutInitWindowSize(960, 640);
    glutCreateWindow("ColdFlow CG CO5 - Cohen-Sutherland 2D Clipping");
    glClearColor(0.035f, 0.055f, 0.085f, 1.0f);
    glutDisplayFunc(display);
    glutKeyboardFunc(keyboard);
    glutMainLoop();
    return 0;
}
