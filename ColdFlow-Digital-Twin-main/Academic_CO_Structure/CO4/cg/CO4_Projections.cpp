// =============================================================================
// Project : ColdFlow Warehouse Management
// Subject : Computer Graphics (CG) | Course Outcome: CO4
// File    : CO4_Projections.cpp
// Purpose : Perspective and Orthographic Top/Front camera projections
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

enum class ViewMode { Perspective, OrthographicTop, OrthographicFront };
static ViewMode viewMode = ViewMode::Perspective;
static float cameraAngle = 0.0f;

static void drawText(float x, float y, const char* s) {
    glRasterPos2f(x, y);
    for (int i = 0; s[i] != '\0'; ++i) {
        glutBitmapCharacter(GLUT_BITMAP_8_BY_13, s[i]);
    }
}

static void drawChamber(float x, float r, float g, float b) {
    glPushMatrix();
    glTranslatef(x, 0.0f, 0.0f);
    glColor3f(r, g, b);
    glPushMatrix();
    glScalef(2.4f, 0.16f, 2.2f);
    glutSolidCube(1.0);
    glPopMatrix();

    glColor3f(0.85f, 0.90f, 0.96f);
    glPushMatrix();
    glTranslatef(0.0f, 0.85f, 0.0f);
    glScalef(2.4f, 1.6f, 2.2f);
    glutWireCube(1.0);
    glPopMatrix();
    glPopMatrix();
}

static void applyProjection(int w, int h) {
    h = std::max(1, h);
    glViewport(0, 0, w, h);
    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    float aspect = (float)w / (float)h;

    if (viewMode == ViewMode::Perspective) {
        gluPerspective(45.0, aspect, 1.0, 100.0);
    } else if (viewMode == ViewMode::OrthographicTop) {
        float orthoSize = 5.5f;
        glOrtho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, -30.0, 30.0);
    } else {
        float orthoSize = 4.5f;
        glOrtho(-orthoSize * aspect, orthoSize * aspect, -orthoSize, orthoSize, -30.0, 30.0);
    }
    glMatrixMode(GL_MODELVIEW);
}

static void display() {
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
    int w = glutGet(GLUT_WINDOW_WIDTH), h = std::max(1, glutGet(GLUT_WINDOW_HEIGHT));
    applyProjection(w, h);

    glLoadIdentity();
    if (viewMode == ViewMode::Perspective) {
        glTranslatef(0.0f, -0.5f, -11.0f);
        glRotatef(22.0f, 1.0f, 0.0f, 0.0f);
        glRotatef(cameraAngle, 0.0f, 1.0f, 0.0f);
    } else if (viewMode == ViewMode::OrthographicTop) {
        glRotatef(90.0f, 1.0f, 0.0f, 0.0f);
    } else {
        glTranslatef(0.0f, -0.7f, -6.0f);
    }

    drawChamber(-3.0f, 0.0f, 0.53f, 1.0f);   // Freezer
    drawChamber( 0.0f, 0.0f, 0.90f, 0.46f);  // Chiller
    drawChamber( 3.0f, 1.0f, 0.24f, 0.0f);   // Ambient

    // 2D HUD
    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    gluOrtho2D(0, w, 0, h);
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();
    glDisable(GL_DEPTH_TEST);

    const char* name = (viewMode == ViewMode::Perspective) ? "PERSPECTIVE [P]" :
                       (viewMode == ViewMode::OrthographicTop) ? "ORTHOGRAPHIC TOP [T]" : "ORTHOGRAPHIC FRONT [F]";
    char buf[128];
    std::snprintf(buf, sizeof(buf), "CO4 Active Projection: %s", name);
    glColor3f(0.22f, 0.74f, 0.97f);
    drawText(18, h - 26, buf);
    glColor3f(0.85f, 0.90f, 0.95f);
    drawText(18, 22, "Controls: P Perspective | T Ortho Top | F Ortho Front | A/D Orbit | ESC Exit");

    glEnable(GL_DEPTH_TEST);
    glutSwapBuffers();
}

static void keyboard(unsigned char key, int, int) {
    if (key == 'p' || key == 'P') viewMode = ViewMode::Perspective;
    else if (key == 't' || key == 'T') viewMode = ViewMode::OrthographicTop;
    else if (key == 'f' || key == 'F') viewMode = ViewMode::OrthographicFront;
    else if (key == 'a' || key == 'A') cameraAngle -= 5.0f;
    else if (key == 'd' || key == 'D') cameraAngle += 5.0f;
    else if (key == 27) std::exit(0);
    glutPostRedisplay();
}

int main(int argc, char** argv) {
    glutInit(&argc, argv);
    glutInitDisplayMode(GLUT_DOUBLE | GLUT_RGB | GLUT_DEPTH);
    glutInitWindowSize(1024, 680);
    glutCreateWindow("ColdFlow CG CO4 - Perspective & Orthographic Projections");
    glClearColor(0.035f, 0.055f, 0.085f, 1.0f);
    glEnable(GL_DEPTH_TEST);
    glutDisplayFunc(display);
    glutReshapeFunc(applyProjection);
    glutKeyboardFunc(keyboard);
    glutMainLoop();
    return 0;
}
